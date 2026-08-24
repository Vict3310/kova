/**
 * PUT /api/kyc/verify
 *
 * Admin endpoint to update a user's KYC status and tier.
 * Caller must be verified as an admin via wallet signature.
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { getClientIp } from '@/lib/request';
import { verifyAdminAuth } from '@/lib/admin-auth';
import { NotificationService } from '@/lib/notifications';

const VALID_KYC_STATUSES = ['approved', 'rejected'];
const VALID_TIERS = ['tier_1', 'tier_2', 'tier_3', 'tier_4', null];

export async function PUT(req: NextRequest) {
  const clientIp = getClientIp(req);
  const rateCheck = await checkRateLimit(clientIp, 'verify-admin');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
  }

  // SECURITY: read raw body first so the signature can be bound to it
  const rawBody = await req.text();
  const { authorized, wallet: callerWallet } = await verifyAdminAuth(req, { prefix: 'KYC_UPDATE', rawBody });
  if (!authorized || !callerWallet) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  // Per-wallet rate limit (wallet verified by signature)
  const walletRateCheck = await checkRateLimit(`wallet:${callerWallet}`, 'kyc-verify');
  if (!walletRateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded for this wallet' }, { status: 429 });
  }

  try {
    const { wallet, status, reason: rejectionReason, tier } = JSON.parse(rawBody);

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
