/**
 * PUT /api/kyc/verify
 *
 * Admin endpoint to update a user's KYC status and tier.
 * Caller must be verified as an admin via wallet signature.
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { client } from '@/lib/thirdweb';
import { NotificationService } from '@/lib/notifications';

const VALID_KYC_STATUSES = ['approved', 'rejected'];
const VALID_TIERS = ['tier_1', 'tier_2', 'tier_3', 'tier_4', null];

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

  // Message format: KYC_UPDATE:${timestamp}
  const messageParts = message.split(':');
  if (messageParts[0] !== 'KYC_UPDATE') {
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

export async function PUT(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'verify-admin');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
  }

  const { authorized, reason } = await verifyAdminCaller(req);
  if (!authorized) {
    return NextResponse.json({ error: `Unauthorized: ${reason || 'Admin authentication required'}` }, { status: 403 });
  }

  try {
    const { wallet, status, reason: rejectionReason, tier } = await req.json();

    // ── 1. INPUT VALIDATION ─────────────────────────────────────────────
    if (!wallet) {
      return NextResponse.json({ error: 'Missing wallet address' }, { status: 400 });
    }

    if (!VALID_KYC_STATUSES.includes(status)) {
      return NextResponse.json({ error: 'Invalid KYC status. Must be approved or rejected' }, { status: 400 });
    }

    // If rejected, a reason is required
    if (status === 'rejected' && !rejectionReason) {
      return NextResponse.json({ error: 'Rejection reason is required' }, { status: 400 });
    }

    // Validate tier if provided
    if (tier !== undefined && !VALID_TIERS.includes(tier)) {
      return NextResponse.json({ error: 'Invalid KYC tier. Must be tier_1, tier_2, tier_3, tier_4, or null' }, { status: 400 });
    }

    // Validate Ethereum address format
    const ETH_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
    if (!ETH_ADDRESS_RE.test(wallet)) {
      return NextResponse.json({ error: 'Invalid wallet address' }, { status: 400 });
    }

    // ── 2. UPDATE PROFILE KYC STATUS ────────────────────────────────────
    const updates: Record<string, unknown> = {
      kyc_status: status,
      updated_at: new Date().toISOString(),
    };

    if (tier !== undefined) {
      updates.kyc_tier = tier;
    }

    if (status === 'rejected') {
      updates.kyc_rejection_reason = rejectionReason;
    }

    const { data: updatedProfile, error: updateError } = await supabaseAdmin!
      .from('profiles')
      .update(updates)
      .eq('wallet_address', wallet.toLowerCase())
      .select('id, kyc_status, kyc_tier')
      .single();

    if (updateError) {
      console.error('KYC update error:', updateError);
      return NextResponse.json({ error: 'Failed to update KYC status' }, { status: 500 });
    }

    if (!updatedProfile) {
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
    }

    if (updatedProfile.kyc_status === 'approved') {
      NotificationService.sendToUser(updatedProfile.id, 'kyc.approved', {
        tier: updatedProfile.kyc_tier || tier || '1',
      }).catch(err => console.error('[KYC] Notification error:', err));
    } else if (updatedProfile.kyc_status === 'rejected') {
      NotificationService.sendToUser(updatedProfile.id, 'kyc.rejected', {
        tier: updatedProfile.kyc_tier || tier || '1',
        reason: rejectionReason,
      }).catch(err => console.error('[KYC] Notification error:', err));
    }

    return NextResponse.json({
      success: true,
      status: updatedProfile.kyc_status,
      tier: updatedProfile.kyc_tier ?? tier ?? null,
    });
  } catch (err: unknown) {
    console.error('KYC verify error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
