/**
 * POST /api/disputes/evidence
 *
 * Upload dispute evidence (receipt, screenshot, chat_log, document).
 * Requires wallet signature to prove ownership of the message.
 * Caller must be a party to the dispute or an admin.
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce, parseSignedMessage, isSignedMessageExpired, logSecurityEvent } from '@/lib/security';
import { client } from '@/lib/thirdweb';

const VALID_EVIDENCE_TYPES = ['receipt', 'screenshot', 'chat_log', 'document'];

export async function POST(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'dispute-evidence');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded. Try again later.' }, { status: 429 });
  }

  try {
    const {
      dispute_id,
      evidence_type,
      description,
      wallet,
      signature,
      message,
    } = await req.json();

    // ── 1. REQUIRED FIELDS ──────────────────────────────────────────────
    if (!dispute_id || !evidence_type || !wallet || !signature || !message) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    // ── 2. INPUT VALIDATION ─────────────────────────────────────────────
    if (!VALID_EVIDENCE_TYPES.includes(evidence_type)) {
      return NextResponse.json({ error: 'Invalid evidence_type. Must be one of: receipt, screenshot, chat_log, document' }, { status: 400 });
    }

    // Validate Ethereum address format
    const ETH_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
    if (!ETH_ADDRESS_RE.test(wallet)) {
      return NextResponse.json({ error: 'Invalid wallet address' }, { status: 400 });
    }

    const sanitizedDescription = description
      ? (description.replace(/[\x00-\x1F\x7F]/g, '').trim().substring(0, 2048) || '')
      : null;

    if (!sanitizedDescription) {
      return NextResponse.json({ error: 'Description is required and cannot contain only whitespace' }, { status: 400 });
    }

    // ── 3. VERIFY CALLER WALLET SIGNATURE ──────────────────────────────
    const parsed = parseSignedMessage(message);
    if (!parsed?.nonce || !parsed.timestamp || isSignedMessageExpired(parsed.timestamp)) {
      return NextResponse.json({ error: 'Signature expired' }, { status: 401 });
    }

    const isValid = await verifySignature({ client, address: wallet.toLowerCase(), signature, message });
    if (!isValid) {
      await logSecurityEvent(supabaseAdmin, 'evidence_upload_signature_rejected', { disputeId: dispute_id, wallet }, { actorWallet: wallet, severity: 'warn' });
      return NextResponse.json({ error: 'Invalid signature: wallet ownership verification failed' }, { status: 401 });
    }

    // ── 3b. PER-WALLET RATE LIMIT (wallet is verified by signature) ─────
    const walletRateCheck = await checkRateLimit(`wallet:${wallet.toLowerCase()}`, 'dispute-evidence');
    if (!walletRateCheck.allowed) {
      return NextResponse.json({ error: 'Rate limit exceeded for this wallet. Try again later.' }, { status: 429 });
    }

    // P0.2: NONCE REPLAY PROTECTION
    const nonceResult = await consumeNonce(supabaseAdmin, parsed.nonce);
    if (!nonceResult.ok) {
      await logSecurityEvent(supabaseAdmin, 'evidence_upload_nonce_rejected', { disputeId: dispute_id, wallet, reason: nonceResult.error }, { actorWallet: wallet, severity: 'warn' });
      return NextResponse.json({ error: nonceResult.error || 'Nonce already used. Please try again.' }, { status: nonceResult.duplicate ? 400 : 500 });
    }

    // ── 4. CHECK CALLER IS A PARTY TO THE DISPUTE OR IS AN ADMIN ────────
    const { data: profile, error: profileError } = await supabaseAdmin!
      .from('profiles')
      .select('role')
      .eq('wallet_address', wallet.toLowerCase())
      .maybeSingle();

    if (profileError || !profile) {
      return NextResponse.json({ error: 'Profile not found' }, { status: 403 });
    }

    const isCallerAdmin = profile.role === 'admin';

    // Verify dispute exists and caller is a party (buyer_id or vendor_id) or admin
    const { data: dispute, error: disputeError } = await supabaseAdmin!
      .from('disputes')
      .select('buyer_id, vendor_id, deal_id')
      .eq('id', dispute_id)
      .maybeSingle();

    if (disputeError) {
      console.error('Dispute lookup error:', disputeError);
      return NextResponse.json({ error: 'Failed to verify dispute' }, { status: 500 });
    }

    if (!dispute) {
      return NextResponse.json({ error: 'Dispute not found' }, { status: 404 });
    }

    if (!isCallerAdmin && dispute.buyer_id !== wallet.toLowerCase() && dispute.vendor_id !== wallet.toLowerCase()) {
      return NextResponse.json({ error: 'You are not a party to this dispute' }, { status: 403 });
    }

    // ── 5. CREATE EVIDENCE RECORD ──────────────────────────────────────
    const { data: evidence, error: evidenceError } = await supabaseAdmin!
      .from('dispute_evidence')
      .insert({
        dispute_id,
        evidence_type,
        description: sanitizedDescription,
        uploaded_by: wallet.toLowerCase(),
        status: 'Uploaded',
      })
      .select('id, evidence_type, uploaded_at')
      .single();

    if (evidenceError) {
      console.error('Evidence insert error:', evidenceError);
      await logSecurityEvent(supabaseAdmin, 'evidence_upload_insert_failed', { disputeId: dispute_id, wallet, error: String(evidenceError.message) }, { actorWallet: wallet, severity: 'error' });
      return NextResponse.json({ error: 'Failed to upload evidence' }, { status: 500 });
    }

    await logSecurityEvent(supabaseAdmin, 'evidence_upload_completed', { disputeId: dispute_id, evidenceType: evidence_type, wallet }, { actorWallet: wallet, severity: 'info' });
    return NextResponse.json({ success: true, evidence: { id: evidence.id, evidence_type: evidence.evidence_type, uploaded_at: evidence.uploaded_at } });
  } catch (err: unknown) {
    console.error('Evidence upload error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
