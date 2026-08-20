import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { constantTimeCompareStrings } from '@/lib/security';
import { NotificationService } from '@/lib/notifications';
import { getFailSafeMessage, isFailSafeEnabled } from '@/lib/failsafe';
import { alatpayConfigured } from '@/lib/alatpay';
import { assertDealTransition } from '@/lib/escrow';

function getClientIp(req: NextRequest): string {
  const realIp = req.headers.get("x-real-ip");
  if (realIp) return realIp.trim();
  const forwardedFor = req.headers.get("x-forwarded-for");
  if (forwardedFor) {
    const firstIp = forwardedFor.split(',')[0]?.trim();
    if (firstIp) return firstIp;
  }
  return "unknown";
}

export async function POST(req: NextRequest) {
  const clientIp = getClientIp(req);
  const rateCheck = await checkRateLimit(clientIp, "alatpay-webhook");
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  if (isFailSafeEnabled('webhook')) {
    console.warn(`[KOVA] Fail-safe active for webhook: ${getFailSafeMessage('webhook')}`);
    return NextResponse.json(
      {
        error: 'Webhook processing is temporarily unavailable because the service is in fail-safe mode.',
        failSafe: true,
        reasons: getFailSafeMessage('webhook'),
      },
      { status: 503 }
    );
  }

  if (!alatpayConfigured()) {
    return NextResponse.json({ error: 'ALATPay is not configured' }, { status: 500 });
  }

  // 1. AUTHENTICATION: ALATPay sends Ocp-Apim-Subscription-Key header
  const subscriptionKey = req.headers.get('Ocp-Apim-Subscription-Key');
  if (!subscriptionKey || !constantTimeCompareStrings(subscriptionKey, process.env.ALATPAY_SECRET_KEY || '')) {
    return NextResponse.json({ error: 'Invalid subscription key' }, { status: 401 });
  }

  if (!supabaseAdmin) {
    return NextResponse.json({ error: 'Service configuration error' }, { status: 500 });
  }

  try {
    const payload = await req.json();

    // Payload shape: { status, message, data: { id, transactionId, orderId, amount, currency, status, ... } }
    const data = payload.data ?? payload;
    const transactionId: string = data.transactionId ?? data.id;
    const orderId: string = data.orderId ?? '';
    const txnStatus: string = data.status ?? payload.status ?? '';

    // Only settle successful debits
    if (!['SUCCESS', 'success', 'PAID', 'paid'].includes(txnStatus)) {
      return NextResponse.json({ status: 'Ignored (non-success status)' });
    }

    // orderId is deal_<uuid> — the safe_link_id binding
    const dealId = orderId.startsWith('deal_') ? orderId.slice(5) : null;
    if (!dealId || !transactionId) {
      return NextResponse.json({ status: 'No deal ID' });
    }

    // ── INTENT GATE: only a server-created intent may fund a deal.
    // A spoofed/leaked subscription key alone is not sufficient — the
    // transaction must correspond to an intent we initiated. ──
    const { data: intent, error: intentFetchError } = await supabaseAdmin
      .from('alatpay_intents')
      .select('transaction_id, deal_id, amount_kobo, status')
      .eq('transaction_id', transactionId)
      .maybeSingle();

    if (intentFetchError || !intent || intent.status !== 'pending') {
      console.warn(`[ALATPay] Webhook transaction ${transactionId} has no pending intent — ignoring`);
      return NextResponse.json({ status: 'Ignored (no matching intent)' });
    }

    if (intent.deal_id !== dealId) {
      console.warn(`[ALATPay] Webhook intent deal mismatch: intent=${intent.deal_id}, order=${dealId}`);
      return NextResponse.json({ status: 'Ignored (deal mismatch)' });
    }

    // ── IDEMPOTENCY CHECK ──
    const { data: alreadyProcessed } = await supabaseAdmin
      .from('processed_payments')
      .select('id')
      .eq('reference', transactionId)
      .maybeSingle();

    if (alreadyProcessed) {
      console.log(`[ALATPay] Webhook transaction ${transactionId} already processed — skipping`);
      return NextResponse.json({ status: 'Already processed' });
    }

    // ── Fetch deal to verify amount and status ──
    const { data: deal, error: fetchError } = await supabaseAdmin
      .from('deals')
      .select('id, item_name, price_naira, status, buyer_wallet, vendor_wallet, vendor_id')
      .eq('id', dealId)
      .maybeSingle();

    if (fetchError || !deal) {
      return NextResponse.json({ error: 'Deal not found' }, { status: 404 });
    }

    // ── AMOUNT VERIFICATION (fail closed) against the recorded intent ──
    const paidNaira = Number(data.amount ?? 0);
    if (paidNaira * 100 !== intent.amount_kobo) {
      console.error(`[ALATPay] Amount mismatch for deal ${dealId}: paid=${paidNaira}, intent=${intent.amount_kobo / 100} NGN`);
      return NextResponse.json({ error: 'Amount mismatch' }, { status: 400 });
    }

    // ── STATE MACHINE: Pending → Funded only ──
    assertDealTransition(deal.status, 'Funded');

    // ── Atomic status update — only if deal is Pending ──
    if (deal.status === 'Pending') {
      const { error: updateError } = await supabaseAdmin!
        .from('deals')
        .update({ status: 'Funded' })
        .eq('id', dealId)
        .eq('status', 'Pending');

      if (updateError) {
        console.error('[ALATPay] Deal status update error:', updateError);
        return NextResponse.json({ error: 'Update failed' }, { status: 500 });
      }

      const { error: insertError } = await supabaseAdmin
        .from('processed_payments')
        .insert({
          reference: transactionId,
          deal_id: dealId,
          amount_kobo: Math.round(paidNaira * 100),
          currency: 'NGN',
          status: 'success',
          buyer_wallet: deal.buyer_wallet?.toLowerCase() ?? null,
        });

      if (insertError) {
        console.error('[ALATPay] Failed to record processed payment:', insertError);
      }

      // Mark intent settled so a replay cannot double-fund
      const { error: intentUpdateError } = await supabaseAdmin
        .from('alatpay_intents')
        .update({ status: 'settled' })
        .eq('transaction_id', transactionId)
        .eq('status', 'pending');

      if (intentUpdateError) {
        console.error('[ALATPay] Failed to settle intent:', intentUpdateError);
      }

      // Notify vendor that the deal is funded
      try {
        if (deal.vendor_id) {
          await NotificationService.sendToUser(deal.vendor_id, 'deal.funded', {
            dealId,
            itemName: deal.item_name,
            price: deal.price_naira,
          });
        }
      } catch (notifyErr) {
        console.error('[ALATPay] Notification error:', notifyErr);
      }
    }

    return NextResponse.json({ status: 'OK' });
  } catch (err: unknown) {
    console.error('[ALATPay] Webhook error:', err);
    return NextResponse.json({ error: 'Webhook processing failed' }, { status: 500 });
  }
}