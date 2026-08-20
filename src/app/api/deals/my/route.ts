import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce, isSignedMessageExpired, parseSignedMessage } from '@/lib/security';
import { client } from '@/lib/thirdweb';

const ETH_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

/**
 * GET /api/deals/my?wallet=...&signature=...&message=...
 * Returns the deals where the signed wallet is vendor or buyer.
 * Replaces the client-side anon Supabase reads that return nothing under RLS.
 */
export async function GET(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'default');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429 });
  }

  const { searchParams } = new URL(req.url);
  const wallet = searchParams.get('wallet');
  const signature = searchParams.get('signature');
  const message = searchParams.get('message');

  if (!wallet || !signature || !message) {
    return NextResponse.json({ error: 'wallet, signature and message required' }, { status: 400 });
  }

  if (!ETH_ADDRESS_RE.test(wallet)) {
    return NextResponse.json({ error: 'Invalid wallet address' }, { status: 400 });
  }

  const parsed = parseSignedMessage(message);
  if (!parsed?.nonce || !parsed.timestamp || isSignedMessageExpired(parsed.timestamp)) {
    return NextResponse.json({ error: 'Signature expired' }, { status: 401 });
  }

  const isValid = await verifySignature({ client, address: wallet, signature, message });
  if (!isValid) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  const nonceResult = await consumeNonce(supabaseAdmin, parsed.nonce);
  if (!nonceResult.ok) {
    return NextResponse.json({ error: nonceResult.error || 'Nonce already used. Please try again.' }, { status: nonceResult.duplicate ? 400 : 500 });
  }

  const normalized = wallet.toLowerCase();

  const { data: deals, error } = await supabaseAdmin!
    .from('deals')
    .select('id, safe_link_id, item_name, price_celo, price_naira, service_fee, payout_naira, status, vendor_wallet, buyer_wallet, blockchain_deal_id, created_at')
    .or(`vendor_wallet.eq.${normalized},buyer_wallet.eq.${normalized}`)
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) {
    console.error('[Deals My] Query error:', error.message);
    return NextResponse.json({ error: 'Failed to fetch deals' }, { status: 500 });
  }

  return NextResponse.json({ deals: deals ?? [] });
}