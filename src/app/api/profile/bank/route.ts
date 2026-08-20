import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce, isSignedMessageExpired, parseSignedMessage } from '@/lib/security';
import { encryptPii } from '@/lib/pii';

export async function POST(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'default');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429 });
  }

  try {
    const { wallet, bank_name, account_number, signature, message } = await req.json();

    if (!wallet || !bank_name || !account_number || !signature || !message) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const parsed = parseSignedMessage(message);
    if (!parsed?.nonce || !parsed.timestamp || isSignedMessageExpired(parsed.timestamp)) {
      return NextResponse.json({ error: 'Signature expired' }, { status: 401 });
    }

    const isValid = await verifySignature({ address: wallet, signature, message });
    if (!isValid) {
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
    }

    const nonceResult = await consumeNonce(supabaseAdmin, parsed.nonce);
    if (!nonceResult.ok) {
      return NextResponse.json({ error: nonceResult.error || 'Nonce already used. Please try again.' }, { status: nonceResult.duplicate ? 400 : 500 });
    }

    if (!/^\d{10}$/.test(account_number)) {
      return NextResponse.json({ error: 'Account number must be 10 digits' }, { status: 400 });
    }

    if (bank_name.trim().length < 2 || bank_name.trim().length > 100) {
      return NextResponse.json({ error: 'Invalid bank name' }, { status: 400 });
    }

    let encryptedHex: string;
    try {
      encryptedHex = encryptPii(account_number);
    } catch (encErr: unknown) {
      console.error('[bank] Encryption error:', encErr instanceof Error ? encErr.message : String(encErr));
      return NextResponse.json({ error: 'Encryption service unavailable' }, { status: 500 });
    }

    const { error } = await supabaseAdmin!
      .from('profiles')
      .update({
        bank_name: bank_name.trim(),
        account_number_encrypted: Buffer.from(encryptedHex, 'hex'),
      })
      .eq('wallet_address', wallet.toLowerCase());

    if (error) {
      console.error('[bank] Update error:', error);
      return NextResponse.json({ error: 'Failed to save bank details' }, { status: 500 });
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    console.error('[bank] Error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'default');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429 });
  }

  try {
    const wallet = req.nextUrl.searchParams.get('wallet');
    const signature = req.nextUrl.searchParams.get('signature');
    const message = req.nextUrl.searchParams.get('message');
    if (!wallet) return NextResponse.json({ error: 'Missing wallet' }, { status: 400 });

    // IDOR fix: require a signature from the wallet being queried.
    if (!signature || !message) {
      return NextResponse.json({ error: 'Wallet signature required' }, { status: 401 });
    }

    const parsed = parseSignedMessage(message);
    if (!parsed?.nonce || !parsed.timestamp || isSignedMessageExpired(parsed.timestamp)) {
      return NextResponse.json({ error: 'Signature expired' }, { status: 401 });
    }

    const isValid = await verifySignature({ address: wallet, signature, message });
    if (!isValid) {
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
    }

    const nonceResult = await consumeNonce(supabaseAdmin, parsed.nonce);
    if (!nonceResult.ok) {
      return NextResponse.json({ error: nonceResult.error || 'Nonce already used. Please try again.' }, { status: nonceResult.duplicate ? 400 : 500 });
    }

    const { data, error } = await supabaseAdmin!
      .from('profiles')
      .select('bank_name, account_number_encrypted')
      .eq('wallet_address', wallet.toLowerCase())
      .maybeSingle();

    if (error) {
      // Column may not exist yet (migration pending) — return empty rather than 500
      console.warn('[bank] GET query error:', error.message);
      return NextResponse.json({ bank_name: '', has_account: false });
    }
    if (!data) return NextResponse.json({ bank_name: '', has_account: false });

    return NextResponse.json({
      bank_name: data.bank_name || '',
      has_account: !!data.account_number_encrypted,
    });
  } catch {
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
