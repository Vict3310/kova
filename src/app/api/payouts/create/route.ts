import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce, isSignedMessageExpired, parseSignedMessage } from '@/lib/security';
import { encryptPii } from '@/lib/pii';
import { client } from '@/lib/thirdweb';
import { getClientIp } from '@/lib/request';

const MAX_PAYOUT_NAIRA = 10_000_000; // ₦10M per payout
const MIN_PAYOUT_NAIRA = 1_000;      // ₦1,000 minimum

function isValidDecimal(value: unknown, min: number, max: number): boolean {
  const num = typeof value === 'number' ? value : parseFloat(String(value));
  return !isNaN(num) && isFinite(num) && num >= min && num <= max;
}

export async function POST(req: NextRequest) {
  const clientIp = getClientIp(req);
  const rateCheck = await checkRateLimit(clientIp, 'payout-create');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded. Max 5 payouts per hour.' }, { status: 429 });
  }

  try {
    const {
      amount_naira, bank_name, account_number, account_name,
      wallet, signature, message,
    } = await req.json();

    // ── 0. REQUIRED FIELDS ───────────────────────────────────────────────
    if (!amount_naira || !bank_name || !account_number || !account_name || !wallet || !signature || !message) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    // ── 1. INPUT VALIDATION ──────────────────────────────────────────────
    if (!isValidDecimal(amount_naira, MIN_PAYOUT_NAIRA, MAX_PAYOUT_NAIRA)) {
      return NextResponse.json(
        { error: `Invalid amount_naira: must be between ₦${MIN_PAYOUT_NAIRA.toLocaleString()} and ₦${MAX_PAYOUT_NAIRA.toLocaleString()}` },
        { status: 400 }
      );
    }

    if (typeof bank_name !== 'string' || bank_name.trim().length < 2) {
      return NextResponse.json({ error: 'Invalid bank_name' }, { status: 400 });
    }
    if (typeof account_number !== 'string' || !/^\d{10}$/.test(account_number.trim())) {
      return NextResponse.json({ error: 'Invalid account_number' }, { status: 400 });
    }

    const sanitizedBankName = bank_name.trim().substring(0, 128);
    const sanitizedAccountName = account_name ? String(account_name).trim().substring(0, 128) : null;

    // ── 2. VERIFY WALLET SIGNATURE ───────────────────────────────────────
    const parsed = parseSignedMessage(message);
    if (!parsed?.nonce || !parsed.timestamp || isSignedMessageExpired(parsed.timestamp)) {
      return NextResponse.json({ error: 'Signature expired' }, { status: 401 });
    }

    const isValid = await verifySignature({
      client,
      address: wallet.toLowerCase(),
      signature,
      message,
    });
    if (!isValid) {
      return NextResponse.json({ error: 'Invalid signature: wallet ownership verification failed' }, { status: 401 });
    }

    // ── 2b. PER-WALLET RATE LIMIT (wallet is verified by signature) ─────
    const walletRateCheck = await checkRateLimit(`wallet:${wallet.toLowerCase()}`, 'payout-create');
    if (!walletRateCheck.allowed) {
      return NextResponse.json({ error: 'Rate limit exceeded for this wallet.' }, { status: 429 });
    }

    // P0.2: NONCE REPLAY PROTECTION
    const nonceResult = await consumeNonce(supabaseAdmin, parsed.nonce);
    if (!nonceResult.ok) {
      return NextResponse.json({ error: nonceResult.error || 'Nonce already used. Please try again.' }, { status: nonceResult.duplicate ? 400 : 500 });
    }

    // ── 3. Lookup profile by wallet ──────────────────────────────────────
    const { data: profile, error: profileError } = await supabaseAdmin!
      .from('profiles')
      .select('id')
      .eq('wallet_address', wallet.toLowerCase())
      .single();

    if (profileError || !profile) {
      return NextResponse.json({ error: 'Profile not found for wallet' }, { status: 404 });
    }

    // ── 4. INSERT PAYOUT (account number stored encrypted) ───────────────
    let encryptedAccount: string;
    try {
      encryptedAccount = encryptPii(account_number.trim());
    } catch (encErr: unknown) {
      console.error('[Payout] Encryption error:', encErr instanceof Error ? encErr.message : String(encErr));
      return NextResponse.json({ error: 'Encryption service unavailable' }, { status: 500 });
    }

    const { data, error } = await supabaseAdmin!
      .from('payouts')
      .insert({
        profile_id: profile.id,
        amount_naira: Number(amount_naira),
        bank_name: sanitizedBankName,
        account_number: `\\x${encryptedAccount}`,
        account_name: sanitizedAccountName,
        status: 'Pending',
        provider: 'paystack_transfer',
      })
      .select('id, amount_naira, status')
      .single();

    if (error) {
      console.error('Payout insert error:', error);
      return NextResponse.json({ error: 'Failed to create payout' }, { status: 400 });
    }

    return NextResponse.json({ success: true, payout: data });
  } catch (err: unknown) {
    console.error('Payout create error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
