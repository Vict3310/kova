import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce, isSignedMessageExpired, parseSignedMessage } from '@/lib/security';
import { client } from '@/lib/thirdweb';

const ETH_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const MAX_NAME_LENGTH = 100;
const PHONE_RE = /^\+?[0-9\s-]{7,20}$/;

async function verifyWalletAuth(wallet: string, signature: string, message: string): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  if (!wallet || !signature || !message) {
    return { ok: false, error: 'wallet, signature and message required', status: 400 };
  }

  if (!ETH_ADDRESS_RE.test(wallet)) {
    return { ok: false, error: 'Invalid wallet address', status: 400 };
  }

  const parsed = parseSignedMessage(message);
  if (!parsed?.nonce || !parsed.timestamp || isSignedMessageExpired(parsed.timestamp)) {
    return { ok: false, error: 'Signature expired', status: 401 };
  }

  const isValid = await verifySignature({ client, address: wallet, signature, message });
  if (!isValid) {
    return { ok: false, error: 'Invalid signature', status: 401 };
  }

  const nonceResult = await consumeNonce(supabaseAdmin, parsed.nonce);
  if (!nonceResult.ok) {
    return { ok: false, error: nonceResult.error || 'Nonce already used. Please try again.', status: nonceResult.duplicate ? 400 : 500 };
  }

  return { ok: true };
}

/**
 * GET /api/profile?wallet=...&signature=...&message=...
 * Returns the profile (and shop name) for the signed wallet.
 * Replaces client-side anon Supabase profile reads (blocked by RLS).
 */
export async function GET(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'default');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429 });
  }

  // Auth may arrive as query params (dashboard, settings) or as the
  // x-agent-auth header (admin pages) — accept both.
  let wallet = '';
  let signature = '';
  let message = '';
  const authHeader = req.headers.get('x-agent-auth');
  if (authHeader) {
    try {
      const parsed = JSON.parse(authHeader);
      wallet = String(parsed.wallet ?? '');
      signature = String(parsed.signature ?? '');
      message = String(parsed.message ?? '');
    } catch {
      // fall through to query-param check
    }
  }
  if (!wallet) {
    const { searchParams } = new URL(req.url);
    wallet = searchParams.get('wallet') ?? '';
    signature = searchParams.get('signature') ?? '';
    message = searchParams.get('message') ?? '';
  }

const auth = await verifyWalletAuth(wallet, signature, message);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { data: profile, error } = await supabaseAdmin!
    .from('profiles')
    .select('id, full_name, phone_number, role, kyc_tier, kyc_status, bank_name, created_at')
    .eq('wallet_address', wallet.toLowerCase())
    .maybeSingle();

  if (error) {
    console.error('[Profile GET] Query error:', error.message);
    return NextResponse.json({ error: 'Failed to fetch profile' }, { status: 500 });
  }

  if (!profile) {
    return NextResponse.json({ profile: null });
  }

  const { data: shop } = await supabaseAdmin!
    .from('shops')
    .select('name')
    .eq('owner_id', profile.id)
    .maybeSingle();

  return NextResponse.json({ profile: { ...profile, shop_name: shop?.name ?? '' } });
}

/**
 * POST /api/profile
 * Signed update of full_name / phone_number / shop_name for the wallet.
 * Replaces client-side anon Supabase profile writes (blocked by RLS).
 */
export async function POST(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'profile-update');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429 });
  }

  try {
    const { wallet, signature, message, full_name, phone_number, shop_name } = await req.json();

    const auth = await verifyWalletAuth(wallet, signature, message);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const sanitizedName = String(full_name ?? '').replace(/[\x00-\x1F\x7F]/g, '').trim().substring(0, MAX_NAME_LENGTH);
    const sanitizedPhone = String(phone_number ?? '').replace(/[\x00-\x1F\x7F]/g, '').trim();
    const sanitizedShop = String(shop_name ?? '').replace(/[\x00-\x1F\x7F]/g, '').trim().substring(0, MAX_NAME_LENGTH);

    if (sanitizedPhone && !PHONE_RE.test(sanitizedPhone)) {
      return NextResponse.json({ error: 'Invalid phone number format' }, { status: 400 });
    }

    const { data: profile, error } = await supabaseAdmin!
      .from('profiles')
      .select('id')
      .eq('wallet_address', wallet.toLowerCase())
      .maybeSingle();

    if (error || !profile) {
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
    }

    const { error: updateError } = await supabaseAdmin!
      .from('profiles')
      .update({
        full_name: sanitizedName || null,
        phone_number: sanitizedPhone || null,
      })
      .eq('id', profile.id);

    if (updateError) {
      console.error('[Profile POST] Update error:', updateError.message);
      return NextResponse.json({ error: 'Failed to update profile' }, { status: 500 });
    }

    if (sanitizedShop) {
      const { error: shopError } = await supabaseAdmin!
        .from('shops')
        .upsert({ owner_id: profile.id, name: sanitizedShop }, { onConflict: 'owner_id' });
      if (shopError) {
        console.error('[Profile POST] Shop update error:', shopError.message);
        return NextResponse.json({ error: 'Failed to update shop' }, { status: 500 });
      }
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    console.error('[Profile POST] Error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}