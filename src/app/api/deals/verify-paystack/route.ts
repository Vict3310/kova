import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce, isSignedMessageExpired, logSecurityEvent, parseSignedMessage } from '@/lib/security';

const ETH_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

export async function POST(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'default');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429 });
  }

  try {
    const { reference, deal_id, buyer_wallet, signature, message } = await req.json();

    if (!reference || !deal_id || !buyer_wallet || !signature || !message) {
      return NextResponse.json({ error: 'Missing reference, deal_id, buyer_wallet, signature or message' }, { status: 400 });
    }

    if (!ETH_ADDRESS_RE.test(buyer_wallet)) {
      return NextResponse.json({ error: 'Invalid buyer wallet address' }, { status: 400 });
    }

    // ── 1. BUYER AUTHORIZATION: the caller must prove ownership of buyer_wallet ──
    // Message format: FUND:PAYSTACK:{deal_id}:{nonce}
    const parsed = parseSignedMessage(message);
    if (!parsed?.nonce || !parsed.timestamp || isSignedMessageExpired(parsed.timestamp)) {
      return NextResponse.json({ error: 'Signature expired' }, { status: 401 });
    }

    const isValid = await verifySignature({ address: buyer_wallet, signature, message });
    if (!isValid) {
      await logSecurityEvent(supabaseAdmin, 'verify_paystack_signature_rejected', { dealId: deal_id, reference }, { actorWallet: buyer_wallet, severity: 'warn' });
      return NextResponse.json({ error: 'Invalid signature: wallet ownership verification failed' }, { status: 401 });
    }

    const nonceResult = await consumeNonce(supabaseAdmin, parsed.nonce);
    if (!nonceResult.ok) {
      return NextResponse.json({ error: nonceResult.error || 'Nonce already used. Please try again.' }, { status: nonceResult.duplicate ? 400 : 500 });
    }

    const secret = process.env.PAYSTACK_SECRET_KEY;
    if (!secret) return NextResponse.json({ error: 'Paystack secret key not configured' }, { status: 500 });

    // ── 2. Fetch the deal FIRST — verify it exists and is still Pending ──
    const { data: deal, error: fetchError } = await supabaseAdmin!
      .from('deals')
      .select('id, price_naira, status, safe_link_id')
      .eq('id', deal_id)
      .single();

    if (fetchError || !deal) {
      return NextResponse.json({ error: 'Deal not found' }, { status: 404 });
    }

    if (deal.status !== 'Pending') {
      return NextResponse.json({ success: true, status: deal.status });
    }

    // ── 3. REFERENCE UNIQUENESS: a Paystack reference may only fund one deal ──
    const { data: existingRef } = await supabaseAdmin!
      .from('processed_payments')
      .select('deal_id')
      .eq('reference', reference)
      .maybeSingle();

    if (existingRef) {
      await logSecurityEvent(supabaseAdmin, 'verify_paystack_reference_reuse', { dealId: deal_id, reference }, { actorWallet: buyer_wallet, severity: 'warn' });
      return NextResponse.json({ error: 'This payment reference has already been used for another deal' }, { status: 400 });
    }

    // ── 4. Verify with Paystack ──
    const verifyRes = await fetch(`https://api.paystack.co/transaction/verify/${reference}`, {
      headers: { Authorization: `Bearer ${secret}` },
    });
    const verifyData = await verifyRes.json();

    if (!verifyData.status || verifyData.data?.status !== 'success') {
      return NextResponse.json({ error: 'Paystack verification failed' }, { status: 400 });
    }

    const paidAmount: number = verifyData.data.amount; // kobo

    // ── 5. BINDING CHECK (FAIL CLOSED): metadata.deal_id MUST exist and match.
    // Recycling a reference from another deal is denied even if the amounts line up.
    const metadataDealId = verifyData.data.metadata?.deal_id;
    if (!metadataDealId || metadataDealId !== deal_id) {
      console.error(`[verify-paystack] Reference ${reference} has no matching deal metadata (expected ${deal_id}, got ${metadataDealId ?? 'none'})`);
      await logSecurityEvent(supabaseAdmin, 'verify_paystack_metadata_mismatch', { dealId: deal_id, reference, metadataDealId: metadataDealId ?? null }, { actorWallet: buyer_wallet, severity: 'warn' });
      return NextResponse.json({ error: 'Payment reference does not match this deal' }, { status: 400 });
    }

    // ── 6. AMOUNT VERIFICATION: exact match (fee-inclusive total) ──
    // The buyer funds exactly the item price (escrow fee is paid by the seller).
    const expectedKobo = Math.round(deal.price_naira * 100);
    if (paidAmount !== expectedKobo) {
      console.error(`[verify-paystack] Amount mismatch: paid ${paidAmount}, expected ${expectedKobo}`);
      await logSecurityEvent(supabaseAdmin, 'verify_paystack_amount_mismatch', { dealId: deal_id, reference, paidAmount, expectedKobo }, { actorWallet: buyer_wallet, severity: 'warn' });
      return NextResponse.json({ error: 'Payment amount does not match deal total' }, { status: 400 });
    }

    // ── 7. Persist processed payment (idempotency anchor) BEFORE mutating the deal ──
    const { error: paymentInsertError } = await supabaseAdmin!
      .from('processed_payments')
      .insert({
        reference,
        deal_id,
        amount_kobo: paidAmount,
        currency: 'NGN',
        status: 'success',
        buyer_wallet: buyer_wallet.toLowerCase(),
      });

    if (paymentInsertError) {
      console.error('[verify-paystack] Failed to record processed payment:', paymentInsertError);
      return NextResponse.json({ error: 'Failed to record payment' }, { status: 500 });
    }

    // ── 8. Atomic status update: Pending → Funded, binding buyer_wallet ──
    const { error: updateError } = await supabaseAdmin!
      .from('deals')
      .update({ status: 'Funded', buyer_wallet: buyer_wallet.toLowerCase() })
      .eq('id', deal_id)
      .eq('status', 'Pending');

    if (updateError) {
      console.error('[verify-paystack] Status update error:', updateError);
      await logSecurityEvent(supabaseAdmin, 'verify_paystack_update_failed', { dealId: deal_id, reference, error: String(updateError.message) }, { actorWallet: buyer_wallet, severity: 'error' });
      return NextResponse.json({ error: 'Database update failed' }, { status: 500 });
    }

    await logSecurityEvent(supabaseAdmin, 'verify_paystack_completed', { dealId: deal_id, reference }, { actorWallet: buyer_wallet, severity: 'info' });
    return NextResponse.json({ success: true, status: 'Funded' });
  } catch (err: unknown) {
    console.error('[verify-paystack] Error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}