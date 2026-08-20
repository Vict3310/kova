import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce, isSignedMessageExpired, logSecurityEvent, parseSignedMessage } from '@/lib/security';
import { alatpayConfigured, alatpayValidateAndPay } from '@/lib/alatpay';
import { NotificationService } from '@/lib/notifications';
import { assertDealTransition } from '@/lib/escrow';

const ETH_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const OTP_RE = /^\d{4,8}$/;

export async function POST(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'alatpay-validate');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429 });
  }

  if (!alatpayConfigured()) {
    return NextResponse.json({ error: 'ALATPay is not configured' }, { status: 500 });
  }

  try {
    const { deal_id, buyer_wallet, transaction_id, otp, signature, message } = await req.json();

    if (!deal_id || !transaction_id || !otp || !buyer_wallet || !signature || !message) {
      return NextResponse.json({ error: 'Missing deal_id, transaction_id, otp, buyer_wallet, signature or message' }, { status: 400 });
    }

    if (!ETH_ADDRESS_RE.test(buyer_wallet)) {
      return NextResponse.json({ error: 'Invalid buyer wallet address' }, { status: 400 });
    }

    if (!OTP_RE.test(otp)) {
      return NextResponse.json({ error: 'Invalid OTP' }, { status: 400 });
    }

    // ── 1. BUYER AUTHORIZATION ──
    // Message format: FUND:ALATPAY:VALIDATE:{deal_id}:{nonce}
    const parsed = parseSignedMessage(message);
    if (!parsed?.nonce || !parsed.timestamp || isSignedMessageExpired(parsed.timestamp)) {
      return NextResponse.json({ error: 'Signature expired' }, { status: 401 });
    }

    const isValid = await verifySignature({ address: buyer_wallet, signature, message });
    if (!isValid) {
      await logSecurityEvent(supabaseAdmin, 'alatpay_validate_signature_rejected', { dealId: deal_id, transactionId: transaction_id }, { actorWallet: buyer_wallet, severity: 'warn' });
      return NextResponse.json({ error: 'Invalid signature: wallet ownership verification failed' }, { status: 401 });
    }

    const nonceResult = await consumeNonce(supabaseAdmin, parsed.nonce);
    if (!nonceResult.ok) {
      return NextResponse.json({ error: nonceResult.error || 'Nonce already used. Please try again.' }, { status: nonceResult.duplicate ? 400 : 500 });
    }

    // ── 2. Deal must exist and still be Pending ──
    const { data: deal, error: fetchError } = await supabaseAdmin!
      .from('deals')
      .select('id, price_naira, status, safe_link_id, vendor_wallet, vendor_id, item_name')
      .eq('id', deal_id)
      .single();

    if (fetchError || !deal) {
      return NextResponse.json({ error: 'Deal not found' }, { status: 404 });
    }

    if (deal.status !== 'Pending') {
      return NextResponse.json({ success: true, status: deal.status });
    }

    // ── 3. IDEMPOTENCY: this transactionId may only fund one deal ──
    const { data: existingRef } = await supabaseAdmin!
      .from('processed_payments')
      .select('deal_id')
      .eq('reference', transaction_id)
      .maybeSingle();

    if (existingRef) {
      await logSecurityEvent(supabaseAdmin, 'alatpay_validate_reference_reuse', { dealId: deal_id, transactionId: transaction_id }, { actorWallet: buyer_wallet, severity: 'warn' });
      return NextResponse.json({ error: 'This payment reference has already been used for another deal' }, { status: 400 });
    }

    // ── 4. Authorize the debit with the OTP ──
    const result = await alatpayValidateAndPay(otp, transaction_id);

    if (!result.status || !result.data || !['SUCCESS', 'success', 'PAID', 'paid'].includes(result.data.status || '')) {
      await logSecurityEvent(supabaseAdmin, 'alatpay_validate_rejected', { dealId: deal_id, transactionId: transaction_id, status: result.data?.status || result.message || 'unknown' }, { actorWallet: buyer_wallet, severity: 'warn' });
      return NextResponse.json({ error: result.message || 'ALATPay rejected the OTP' }, { status: 400 });
    }

    // ── 4b. INTENT CHECK: only a server-recorded intent may fund this deal ──
    const { data: intent, error: intentFetchError } = await supabaseAdmin!
      .from('alatpay_intents')
      .select('transaction_id, deal_id, amount_kobo, status')
      .eq('transaction_id', transaction_id)
      .maybeSingle();

    if (intentFetchError || !intent || intent.status !== 'pending') {
      await logSecurityEvent(supabaseAdmin, 'alatpay_validate_intent_missing', { dealId: deal_id, transactionId: transaction_id }, { actorWallet: buyer_wallet, severity: 'warn' });
      return NextResponse.json({ error: 'No pending payment intent for this transaction' }, { status: 400 });
    }

    if (intent.deal_id !== deal_id) {
      await logSecurityEvent(supabaseAdmin, 'alatpay_validate_intent_deal_mismatch', { dealId: deal_id, intentDealId: intent.deal_id, transactionId: transaction_id }, { actorWallet: buyer_wallet, severity: 'warn' });
      return NextResponse.json({ error: 'Payment intent does not match this deal' }, { status: 400 });
    }

    // ── 5. AMOUNT VERIFICATION: exact match against the recorded intent ──
    const expectedNaira = Math.round(deal.price_naira);
    const paidNaira = Number(result.data.amount ?? 0);
    if (paidNaira * 100 !== intent.amount_kobo || paidNaira !== expectedNaira) {
      console.error(`[alatpay-validate] Amount mismatch: paid ${paidNaira}, expected ${expectedNaira}`);
      await logSecurityEvent(supabaseAdmin, 'alatpay_validate_amount_mismatch', { dealId: deal_id, transactionId: transaction_id, paidNaira, expectedNaira }, { actorWallet: buyer_wallet, severity: 'warn' });
      return NextResponse.json({ error: 'Payment amount does not match deal total' }, { status: 400 });
    }

    // ── 5b. STATE MACHINE: Pending → Funded only ──
    assertDealTransition(deal.status, 'Funded');

    // ── 6. Persist processed payment (idempotency anchor) BEFORE mutating the deal ──
    const { error: paymentInsertError } = await supabaseAdmin!
      .from('processed_payments')
      .insert({
        reference: transaction_id,
        deal_id,
        amount_kobo: Math.round(paidNaira * 100),
        currency: 'NGN',
        status: 'success',
        buyer_wallet: buyer_wallet.toLowerCase(),
      });

    if (paymentInsertError) {
      console.error('[alatpay-validate] Failed to record processed payment:', paymentInsertError);
      return NextResponse.json({ error: 'Failed to record payment' }, { status: 500 });
    }

    // ── 7. Atomic status update: Pending → Funded ──
    const { error: updateError } = await supabaseAdmin!
      .from('deals')
      .update({ status: 'Funded', buyer_wallet: buyer_wallet.toLowerCase() })
      .eq('id', deal_id)
      .eq('status', 'Pending');

    if (updateError) {
      console.error('[alatpay-validate] Status update error:', updateError);
      await logSecurityEvent(supabaseAdmin, 'alatpay_validate_update_failed', { dealId: deal_id, transactionId: transaction_id, error: String(updateError.message) }, { actorWallet: buyer_wallet, severity: 'error' });
      return NextResponse.json({ error: 'Database update failed' }, { status: 500 });
    }

    // ── 7b. Mark intent settled (idempotency anchor for the webhook) ──
    const { error: intentUpdateError } = await supabaseAdmin!
      .from('alatpay_intents')
      .update({ status: 'settled' })
      .eq('transaction_id', transaction_id)
      .eq('status', 'pending');

    if (intentUpdateError) {
      console.error('[alatpay-validate] Intent update error:', intentUpdateError);
    }

    // ── 8. Notify vendor + buyer ──
    try {
      if (deal.vendor_id) {
        await NotificationService.sendToUser(deal.vendor_id, 'deal.funded', {
          dealId: deal_id,
          itemName: deal.item_name,
          price: deal.price_naira,
        });
      }
    } catch (notifyErr) {
      console.error('[alatpay-validate] Notification error:', notifyErr);
    }

    await logSecurityEvent(supabaseAdmin, 'alatpay_validate_completed', { dealId: deal_id, transactionId: transaction_id }, { actorWallet: buyer_wallet, severity: 'info' });
    return NextResponse.json({ success: true, status: 'Funded' });
  } catch (err: unknown) {
    console.error('[alatpay-validate] Error:', err);
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed to validate ALATPay payment' }, { status: 500 });
  }
}