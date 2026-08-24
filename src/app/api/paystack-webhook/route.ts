import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { constantTimeCompareStrings, logSecurityEvent } from '@/lib/security';
import { NotificationService } from '@/lib/notifications';
import { getFailSafeMessage, isFailSafeEnabled } from '@/lib/failsafe';
import { assertDealTransition } from '@/lib/escrow';

// P1.8: Prefer x-real-ip (set by Vercel edge proxy) over x-forwarded-for
// to prevent client-side IP spoofing. x-forwarded-for is only used as fallback.
function getClientIp(req: NextRequest): string {
  // x-real-ip is set by Vercel edge proxy and cannot be spoofed by end user
  const realIp = req.headers.get("x-real-ip");
  if (realIp) return realIp.trim();

  // Fallback: first entry in x-forwarded-for
  const forwardedFor = req.headers.get("x-forwarded-for");
  if (forwardedFor) {
    const firstIp = forwardedFor.split(',')[0]?.trim();
    if (firstIp) return firstIp;
  }

  return "unknown";
}

export async function POST(req: NextRequest) {
  // ── RATE LIMIT ──────────────────────────────────────────────────────
  const clientIp = getClientIp(req);
  const rateCheck = await checkRateLimit(clientIp, "paystack-webhook");
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  if (isFailSafeEnabled('webhook')) {
    console.warn(`[SafeTrade] Fail-safe active for webhook: ${getFailSafeMessage('webhook')}`);
    return NextResponse.json(
      {
        error: 'Webhook processing is temporarily unavailable because the service is in fail-safe mode.',
        failSafe: true,
        reasons: getFailSafeMessage('webhook'),
      },
      { status: 503 }
    );
  }

  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) return NextResponse.json({ error: 'Paystack secret key not configured' }, { status: 500 });

  const body = await req.text();
  const signature = req.headers.get('x-paystack-signature');

  // 1. SIGNATURE CHECK: Prevent unauthorized spoofing
  const hash = crypto.createHmac('sha512', secret).update(body).digest('hex');
  if (!signature || !constantTimeCompareStrings(hash, signature)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  // Guard: admin client must be available in server context
  if (!supabaseAdmin) {
    return NextResponse.json({ error: 'Service configuration error' }, { status: 500 });
  }

  const event = JSON.parse(body);

  if (event.event === 'charge.success') {
    const { reference, metadata } = event.data;
    const dealId = metadata?.deal_id;

    if (!dealId) return NextResponse.json({ status: 'No deal ID' });

    // ── IDEMPOTENCY CHECK: Skip if this reference was already processed ─
    const { data: alreadyProcessed } = await supabaseAdmin
      .from('processed_payments')
      .select('id')
      .eq('reference', reference)
      .maybeSingle();

    if (alreadyProcessed) {
      console.log(`[Paystack] Webhook reference ${reference} already processed — skipping`);
      return NextResponse.json({ status: 'Already processed' });
    }

    // 2. VERIFICATION LOOP: Call Paystack directly to confirm truth
    // P1.4: AbortSignal timeout prevents hanging requests in serverless environment
    const verifyRes = await fetch(`https://api.paystack.co/transaction/verify/${reference}`, {
      headers: { Authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(5_000), // 5 second timeout
    });
    const verifyData = await verifyRes.json();

    if (verifyData.status && verifyData.data.status === 'success') {
      const paidAmount = verifyData.data.amount; // In kobo

      // Fetch deal to verify amount
      const { data: deal, error: fetchError } = await supabaseAdmin
        .from('deals')
        .select('id, item_name, price_naira, status, buyer_wallet, vendor_wallet')
        .eq('safe_link_id', dealId)
        .maybeSingle() as { data: { id: string; item_name: string; price_naira: number; status: string; buyer_wallet: string; vendor_wallet: string; } | null; error: unknown | null };

      if (fetchError || !deal) {
        return NextResponse.json({ error: 'Deal not found' }, { status: 404 });
      }

      // 3. AMOUNT VERIFICATION: Prevent underpayment attacks
      const expectedAmountKobo = Math.round(Number(deal.price_naira) * 100); // Convert NGN to kobo
      if (paidAmount < expectedAmountKobo) {
        console.error(`[Paystack] Underpayment for deal ${dealId}: paid=${paidAmount}, expected=${expectedAmountKobo} kobo`);
        return NextResponse.json({ error: 'Underpayment' }, { status: 400 });
      }
      if (paidAmount > expectedAmountKobo) {
        // SECURITY: overpayment may indicate tampering, currency mixups, or
        // a stale deal price — surface it for investigation instead of
        // silently accepting the mismatch.
        console.error(`[Paystack] OVERPAYMENT for deal ${dealId}: paid=${paidAmount}, expected=${expectedAmountKobo} kobo — flagging for review`);
        await logSecurityEvent(supabaseAdmin, 'paystack_overpayment', { dealId, reference, paidAmount, expectedAmountKobo }, { dealId, severity: 'warn' });
      }

      // 3b. STATE MACHINE: Pending → Funded only
      assertDealTransition(deal.status, 'Funded');

      // 4. Atomic status update — only if deal is Pending (prevent stale updates)
      if (deal.status === 'Pending') {
        const { error: updateError } = await supabaseAdmin!
          .from('deals')
          .update({ status: 'Funded' })
          .eq('safe_link_id', dealId)
          .eq('status', 'Pending');

        if (updateError) {
          console.error('[Paystack] Deal status update error:', updateError);
          return NextResponse.json({ error: 'Update failed' }, { status: 500 });
        }

        // Notify Buyer (Payment Confirmed) & Vendor (Deal Funded)
        try {
          const walletsToFetch = [deal.buyer_wallet, deal.vendor_wallet].filter(Boolean);
          if (walletsToFetch.length > 0) {
            const { data: profiles } = await supabaseAdmin
              .from('profiles')
              .select('id, wallet_address')
              .in('wallet_address', walletsToFetch);

            if (profiles) {
              const buyerProfile = profiles.find(p => p.wallet_address.toLowerCase() === deal.buyer_wallet?.toLowerCase());
              const vendorProfile = profiles.find(p => p.wallet_address.toLowerCase() === deal.vendor_wallet?.toLowerCase());

              if (buyerProfile) {
                NotificationService.sendToUser(buyerProfile.id, 'payment.confirmed', {
                  dealId,
                  price: deal.price_naira,
                  reference,
                }).catch(err => console.error('[Paystack] Notification error:', err));
              }

              if (vendorProfile) {
                NotificationService.sendToUser(vendorProfile.id, 'deal.funded', {
                  dealId,
                  itemName: deal.item_name,
                  price: deal.price_naira,
                }).catch(err => console.error('[Paystack] Notification error:', err));
              }
            }
          }
        } catch (notificationErr) {
          console.error('[Paystack] Failed to send notifications:', notificationErr);
        }
      }

      // 5. Record this reference as processed — prevents replay.
      // The UNIQUE(reference) constraint makes this the authoritative
      // idempotency gate; a duplicate insert (23505) means a concurrent
      // delivery already processed this reference.
      const { error: processInsertError } = await supabaseAdmin.from('processed_payments').insert({
        reference,
        deal_id: dealId,
        amount_kobo: paidAmount,
      });
      if (processInsertError) {
        const code = (processInsertError as { code?: string }).code;
        if (code === '23505' || processInsertError.message?.includes('duplicate')) {
          console.warn(`[Paystack] Concurrent duplicate for reference ${reference} — ignoring`);
        } else {
          console.error('[Paystack] Failed to record processed payment:', processInsertError);
        }
      }
    }
  }

  return NextResponse.json({ status: 'Success' });
}