import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce, isSignedMessageExpired, logSecurityEvent, parseSignedMessage } from '@/lib/security';
import { client } from '@/lib/thirdweb';

const ETH_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

const SAFE_FIELDS = [
  'id', 'safe_link_id', 'item_name', 'price_celo', 'price_naira',
  'service_fee', 'payout_naira', 'status', 'vendor_wallet',
  'buyer_wallet', 'blockchain_deal_id', 'created_at',
] as const;

/**
 * GET /api/deals/[id]
 * Public deal lookup by safe_link_id.
 * Returns a sanitized subset of fields — qr_code_secret and other
 * sensitive columns are never exposed to the client.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'default');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429 });
  }

  const { id } = await params;
  if (!id || id.length < 6 || id.length > 64) {
    return NextResponse.json({ error: 'Invalid deal id' }, { status: 400 });
  }

  const { data, error } = await supabaseAdmin!
    .from('deals')
    .select(SAFE_FIELDS.join(','))
    .eq('safe_link_id', id)
    .maybeSingle();

  if (error) {
    console.error('[Deal GET] Query error:', error.message);
    return NextResponse.json({ error: 'Failed to fetch deal' }, { status: 500 });
  }

  if (!data) {
    return NextResponse.json({ error: 'Deal not found' }, { status: 404 });
  }

  return NextResponse.json({ deal: data });
}

/**
 * DELETE /api/deals/[id]
 * Body: { wallet, signature, message }
 * Deletes a deal. Only the vendor who created it may delete it, and only
 * while it is still Pending (never after funding).
 */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'deal-create');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded. Try again later.' }, { status: 429 });
  }

  try {
    const { id } = await params;
    const { wallet, signature, message } = await req.json();

    if (!id || !wallet || !signature || !message) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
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
      await logSecurityEvent(supabaseAdmin, 'deal_delete_signature_rejected', { dealId: id, wallet }, { actorWallet: wallet, severity: 'warn' });
      return NextResponse.json({ error: 'Invalid signature: wallet ownership verification failed' }, { status: 401 });
    }

    const nonceResult = await consumeNonce(supabaseAdmin, parsed.nonce);
    if (!nonceResult.ok) {
      return NextResponse.json({ error: nonceResult.error || 'Nonce already used. Please try again.' }, { status: nonceResult.duplicate ? 400 : 500 });
    }

    // ── Ownership + state check, then delete ─────────────────────────────
    const { data: deal, error: dealError } = await supabaseAdmin!
      .from('deals')
      .select('id, vendor_wallet, status')
      .eq('safe_link_id', id)
      .maybeSingle();

    if (dealError || !deal) {
      return NextResponse.json({ error: 'Deal not found' }, { status: 404 });
    }

    if (deal.vendor_wallet?.toLowerCase() !== wallet.toLowerCase()) {
      return NextResponse.json({ error: 'Only the vendor can delete this deal' }, { status: 403 });
    }

    if (deal.status !== 'Pending') {
      return NextResponse.json({ error: 'Only pending deals can be deleted' }, { status: 409 });
    }

    const { error: deleteError } = await supabaseAdmin!
      .from('deals')
      .delete()
      .eq('id', deal.id)
      .eq('status', 'Pending');

    if (deleteError) {
      console.error('[Deal DELETE] Error:', deleteError);
      return NextResponse.json({ error: 'Failed to delete deal' }, { status: 500 });
    }

    await logSecurityEvent(supabaseAdmin, 'deal_delete_completed', { dealId: id, wallet }, { actorWallet: wallet, severity: 'info' });
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    console.error('[Deal DELETE] Error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}