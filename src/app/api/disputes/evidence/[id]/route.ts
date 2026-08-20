/**
 * DELETE /api/disputes/evidence/[id]
 *
 * Admin-only: removes inappropriate evidence from a dispute.
 * Uses the x-agent-auth header pattern for agent authentication.
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { client } from '@/lib/thirdweb';

/**
 * Verify admin caller via x-agent-auth header.
 */
async function verifyAdminCaller(req: NextRequest): Promise<{ authorized: boolean; wallet?: string; reason?: string }> {
  const authHeader = req.headers.get('x-agent-auth');
  if (!authHeader) {
    return { authorized: false, reason: 'Missing x-agent-auth header' };
  }

  let authData: { wallet?: string; signature?: string; message?: string };
  try {
    authData = JSON.parse(authHeader);
  } catch {
    return { authorized: false, reason: 'Invalid JSON in x-agent-auth header' };
  }

  const { wallet, signature, message } = authData;
  if (!wallet || !signature || !message) {
    return { authorized: false, reason: 'Missing wallet, signature, or message' };
  }

  // Message format: ADMIN_REMOVE_EVIDENCE:${timestamp}
  const messageParts = message.split(':');
  if (messageParts[0] !== 'ADMIN_REMOVE_EVIDENCE') {
    return { authorized: false, reason: 'Invalid message prefix' };
  }
  const timestamp = parseInt(messageParts[1], 10);
  if (isNaN(timestamp) || Date.now() - timestamp > 5 * 60 * 1000) {
    return { authorized: false, reason: 'Signature expired' };
  }

  const isValid = await verifySignature({ client, address: wallet.toLowerCase(), signature, message });
  if (!isValid) {
    return { authorized: false, reason: 'Invalid signature' };
  }

  // Double-check role in DB
  const { data: profile } = await supabaseAdmin!
    .from('profiles')
    .select('role')
    .eq('wallet_address', wallet.toLowerCase())
    .maybeSingle();

  if (!profile || profile.role !== 'admin') {
    return { authorized: false, reason: 'Wallet is not an admin' };
  }

  return { authorized: true, wallet };
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  if (!id || id.length !== 36) {
    return NextResponse.json({ error: 'Invalid evidence id' }, { status: 400 });
  }

  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'verify-admin');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
  }

  const { authorized, wallet, reason } = await verifyAdminCaller(req);
  if (!authorized) {
    return NextResponse.json({ error: `Unauthorized: ${reason || 'Admin authentication required'}` }, { status: 403 });
  }

  try {
    // Verify evidence exists and is associated with a dispute
    const { data: evidence, error: fetchError } = await supabaseAdmin!
      .from('dispute_evidence')
      .select('id, dispute_id, status')
      .eq('id', id)
      .single();

    if (fetchError || !evidence) {
      return NextResponse.json({ error: 'Evidence not found' }, { status: 404 });
    }

    // Soft-delete by marking status as 'Removed'
    const { error: deleteError } = await supabaseAdmin!
      .from('dispute_evidence')
      .update({
        status: 'Removed',
        removed_by: wallet?.toLowerCase() ?? null,
        removed_at: new Date().toISOString(),
      })
      .eq('id', id);

    if (deleteError) {
      console.error('Evidence removal error:', deleteError);
      return NextResponse.json({ error: 'Failed to remove evidence' }, { status: 500 });
    }

    return NextResponse.json({ success: true, id, removed_by: wallet, removed_at: new Date().toISOString() });
  } catch (err: unknown) {
    console.error('Evidence removal error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
