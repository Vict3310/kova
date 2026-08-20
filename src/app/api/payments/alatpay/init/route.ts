import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce, isSignedMessageExpired, logSecurityEvent, parseSignedMessage } from '@/lib/security';
import { alatpayConfigured, alatpaySendOtp } from '@/lib/alatpay';
import { createHash } from 'crypto';

const ETH_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const NGN_ACCOUNT_RE = /^\d{10}$/;

export async function POST(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'alatpay-init');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429 });
  }

  if (!alatpayConfigured()) {
    return NextResponse.json({ error: 'ALATPay is not configured' }, { status: 500 });
  }

  try {
    const { deal_id, account_number, buyer_wallet, signature, message } = await req.json();

    if (!deal_id || !account_number || !buyer_wallet || !signature || !message) {
      return NextResponse.json({ error: 'Missing deal_id, account_number, buyer_wallet, signature or message' }, { status: 400 });
    }

    if (!ETH_ADDRESS_RE.test(buyer_wallet)) {
      return NextResponse.json({ error: 'Invalid buyer wallet address' }, { status: 400 });
    }

    if (!NGN_ACCOUNT_RE.test(account_number)) {
      return NextResponse.json({ error: 'Invalid account number' }, { status: 400 });
    }

    // ── 1. BUYER AUTHORIZATION ──
    // Message format: FUND:ALATPAY:{deal_id}:{nonce}
    const parsed = parseSignedMessage(message);
    if (!parsed?.nonce || !parsed.timestamp || isSignedMessageExpired(parsed.timestamp)) {
      return NextResponse.json({ error: 'Signature expired' }, { status: 401 });
    }

    const isValid = await verifySignature({ address: buyer_wallet, signature, message });
    if (!isValid) {
      await logSecurityEvent(supabaseAdmin, 'alatpay_init_signature_rejected', { dealId: deal_id }, { actorWallet: buyer_wallet, severity: 'warn' });
      return NextResponse.json({ error: 'Invalid signature: wallet ownership verification failed' }, { status: 401 });
    }

    const nonceResult = await consumeNonce(supabaseAdmin, parsed.nonce);
    if (!nonceResult.ok) {
      return NextResponse.json({ error: nonceResult.error || 'Nonce already used. Please try again.' }, { status: nonceResult.duplicate ? 400 : 500 });
    }

    // ── 2. Deal must exist and still be Pending ──
    const { data: deal, error: fetchError } = await supabaseAdmin!
      .from('deals')
      .select('id, price_naira, status')
      .eq('id', deal_id)
      .single();

    if (fetchError || !deal) {
      return NextResponse.json({ error: 'Deal not found' }, { status: 404 });
    }

    if (deal.status !== 'Pending') {
      return NextResponse.json({ success: true, status: deal.status });
    }

    // ── 3. Amount must match the fee-inclusive total (exact match) ──
    const expectedNaira = Math.round(deal.price_naira);

    // ── 4. Initiate OTP direct debit against the Wema account ──
    const orderId = `deal_${deal_id}`;
    const callbackUrl = process.env.ALATPAY_CALLBACK_URL;
    const result = await alatpaySendOtp({
      accountNumber: account_number,
      amount: expectedNaira,
      orderId,
      description: `KOVA Escrow ${deal_id}`,
      callbackUrl,
    });

    if (!result.status || !result.data?.transactionId) {
      await logSecurityEvent(supabaseAdmin, 'alatpay_init_rejected', { dealId: deal_id, accountNumber: account_number, message: result.message || 'unknown' }, { actorWallet: buyer_wallet, severity: 'warn' });
      return NextResponse.json({ error: result.message || 'ALATPay rejected the request' }, { status: 400 });
    }

    // ── 5. Record a server-side intent. Webhooks/validation may only fund
    // a deal when a matching intent exists — a leaked subscription key
    // cannot fake funding for an arbitrary deal. ──
    const accountHash = createHash('sha256').update(account_number).digest('hex');
    const { error: intentError } = await supabaseAdmin!
      .from('alatpay_intents')
      .insert({
        transaction_id: result.data.transactionId,
        deal_id,
        amount_kobo: Math.round(expectedNaira * 100),
        account_number_hash: accountHash,
        status: 'pending',
      });

    if (intentError) {
      console.error('[alatpay-init] Failed to record intent:', intentError);
      await logSecurityEvent(supabaseAdmin, 'alatpay_init_intent_failed', { dealId: deal_id, transactionId: result.data.transactionId, error: String(intentError.message) }, { actorWallet: buyer_wallet, severity: 'error' });
      return NextResponse.json({ error: 'Failed to record payment intent' }, { status: 500 });
    }

    return NextResponse.json({ success: true, transactionId: result.data.transactionId });
  } catch (err: unknown) {
    console.error('[alatpay-init] Error:', err);
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed to initiate ALATPay payment' }, { status: 500 });
  }
}