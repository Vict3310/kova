import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce, isSignedMessageExpired, logSecurityEvent, parseSignedMessage } from '@/lib/security';
import { client } from '@/lib/thirdweb';

const ETH_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

/**
 * POST /api/deals/[id]/raise-dispute
 * Body: { wallet, evidence_notes, evidence_url, signature, message }
 * Raises a dispute on a deal. The caller must be the buyer (or admin).
 * Delegates to the raise_dispute_atomic RPC which performs the DB mutation.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'dispute-evidence');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded. Try again later.' }, { status: 429 });
  }

  try {
    const { id } = await params;
    const { wallet, evidence_notes, evidence_url, signature, message } = await req.json();

    if (!id || !wallet || !signature || !message) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    if (!ETH_ADDRESS_RE.test(wallet)) {
      return NextResponse.json({ error: 'Invalid wallet address' }, { status: 400 });
    }

    const reason = evidence_notes
      ? String(evidence_notes).replace(/[\x00-\x1F\x7F]/g, '').trim().substring(0, 2048)
      : '';
    if (!reason) {
      return NextResponse.json({ error: 'Dispute reason is required' }, { status: 400 });
    }

    const url = evidence_url ? String(evidence_url).trim().substring(0, 2048) : '';
    if (url && !/^https:\/\//.test(url)) {
      return NextResponse.json({ error: 'Evidence URL must be HTTPS' }, { status: 400 });
    }

    // ── Signature + nonce ───────────────────────────────────────────────
    const parsed = parseSignedMessage(message);
    if (!parsed?.nonce || !parsed.timestamp || isSignedMessageExpired(parsed.timestamp)) {
      return NextResponse.json({ error: 'Signature expired' }, { status: 401 });
    }

    const isValid = await verifySignature({ client, address: wallet, signature, message });
    if (!isValid) {
      await logSecurityEvent(supabaseAdmin, 'raise_dispute_signature_rejected', { dealId: id, wallet }, { actorWallet: wallet, severity: 'warn' });
      return NextResponse.json({ error: 'Invalid signature: wallet ownership verification failed' }, { status: 401 });
    }

    const nonceResult = await consumeNonce(supabaseAdmin, parsed.nonce);
    if (!nonceResult.ok) {
      return NextResponse.json({ error: nonceResult.error || 'Nonce already used. Please try again.' }, { status: nonceResult.duplicate ? 400 : 500 });
    }

    // ── Fetch the deal to verify the caller is the buyer or an admin ────
    const { data: deal, error: dealError } = await supabaseAdmin!
      .from('deals')
      .select('id, buyer_wallet, status')
      .eq('safe_link_id', id)
      .maybeSingle();

    if (dealError || !deal) {
      return NextResponse.json({ error: 'Deal not found' }, { status: 404 });
    }

    if (deal.status !== 'Funded' && deal.status !== 'Pending') {
      return NextResponse.json({ error: 'Deal is not in a disputable state' }, { status: 409 });
    }

    const isBuyer = deal.buyer_wallet?.toLowerCase() === wallet.toLowerCase();

    let isAdmin = false;
    if (!isBuyer) {
      const { data: profile } = await supabaseAdmin!
        .from('profiles')
        .select('role')
        .eq('wallet_address', wallet.toLowerCase())
        .maybeSingle();
      isAdmin = profile?.role === 'admin';
    }

    if (!isBuyer && !isAdmin) {
      return NextResponse.json({ error: 'You are not authorized to raise a dispute on this deal' }, { status: 403 });
    }

    // ── Call the atomic RPC ─────────────────────────────────────────────
    const { data: success, error: rpcError } = await supabaseAdmin!.rpc('raise_dispute_atomic', {
      target_link_id: id,
      evidence_notes: reason,
      evidence_url: url || '',
      caller_wallet_param: wallet.toLowerCase(),
    });

    if (rpcError || !success) {
      console.error('[RaiseDispute] RPC error:', rpcError);
      await logSecurityEvent(supabaseAdmin, 'raise_dispute_rpc_failed', { dealId: id, wallet, error: rpcError ? String(rpcError.message) : 'RPC returned false' }, { actorWallet: wallet, severity: 'error' });
      return NextResponse.json({ error: 'Failed to raise dispute' }, { status: 500 });
    }

    await logSecurityEvent(supabaseAdmin, 'raise_dispute_completed', { dealId: id, wallet }, { actorWallet: wallet, severity: 'info' });
    return NextResponse.json({ success: true, status: 'Disputed' });
  } catch (err: unknown) {
    console.error('[RaiseDispute] Error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}