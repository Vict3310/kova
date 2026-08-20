import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from "thirdweb/auth";
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce, constantTimeCompareStrings, logSecurityEvent } from '@/lib/security';
import { NotificationService } from '@/lib/notifications';
import { getFailSafeMessage, isFailSafeEnabled } from '@/lib/failsafe';
import { assertDealTransition } from '@/lib/escrow';

export async function POST(req: NextRequest) {
  try {
    // ── 0. RATE LIMIT (by IP for the initial check, then re-check by wallet after parse) ──
    const clientIp = req.headers.get("x-forwarded-for")?.split(',')[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
    const ipRateCheck = await checkRateLimit(clientIp, "release");
    if (!ipRateCheck.allowed) {
      return NextResponse.json(
        { error: "Rate limit exceeded. Try again later.", resetTime: ipRateCheck.resetTime },
        { status: 429 }
      );
    }

    if (isFailSafeEnabled('release')) {
      console.warn(`[SafeTrade] Fail-safe active for release: ${getFailSafeMessage('release')}`);
      return NextResponse.json(
        {
          error: 'Release action is temporarily unavailable because the service is in fail-safe mode.',
          failSafe: true,
          reasons: getFailSafeMessage('release'),
        },
        { status: 503 }
      );
    }

    const { dealId, signature, message, wallet, nonce } = await req.json();

    if (!dealId || !signature || !message || !wallet || !nonce) {
      return NextResponse.json({ error: 'Missing authentication data' }, { status: 400 });
    }

    // Per-wallet rate limit — cannot be spoofed since wallet is verified by signature
    const walletRateCheck = await checkRateLimit(`wallet:${wallet.toLowerCase()}`, 'release');
    if (!walletRateCheck.allowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded for this wallet. Try again later.' },
        { status: 429 }
      );
    }

    // 1. NONCE VALIDATION: Prevent replay attacks
    // The message must be: "RELEASE:${dealId}:${nonce}"
    const expectedMessage = `RELEASE:${dealId}:${nonce}`;
    if (!constantTimeCompareStrings(message, expectedMessage)) {
      await logSecurityEvent(supabaseAdmin, 'release_message_rejected', { dealId, wallet, nonce }, { dealId, actorWallet: wallet, severity: 'warn' });
      return NextResponse.json({ error: 'Invalid message format' }, { status: 400 });
    }

    // 2. VERIFY SIGNATURE: Ensure the caller owns the wallet
    const isValid = await verifySignature({
      address: wallet,
      signature,
      message,
    });

    if (!isValid) {
      await logSecurityEvent(supabaseAdmin, 'release_signature_rejected', { dealId, wallet, nonce }, { dealId, actorWallet: wallet, severity: 'warn' });
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
    }

    // REPLAY PROTECTION: Persist nonce — reject if already seen
    const nonceResult = await consumeNonce(supabaseAdmin, nonce);
    if (!nonceResult.ok) {
      await logSecurityEvent(supabaseAdmin, 'release_nonce_rejected', { dealId, wallet, nonce, reason: nonceResult.error }, { dealId, actorWallet: wallet, severity: 'warn' });
      return NextResponse.json({ error: nonceResult.error || 'Nonce already used. Please try again.' }, { status: nonceResult.duplicate ? 400 : 500 });
    }

    // 3. FETCH DEAL & VERIFY OWNERSHIP
    const { data: deal, error: fetchError } = await supabaseAdmin!
      .from('deals')
      .select('buyer_wallet, status')
      .eq('safe_link_id', dealId)
      .single();

    if (fetchError || !deal) {
      return NextResponse.json({ error: 'Deal not found' }, { status: 404 });
    }

    // Only the buyer can release funds
    if (deal.buyer_wallet?.toLowerCase() !== wallet.toLowerCase()) {
      await logSecurityEvent(supabaseAdmin, 'release_unauthorized', { dealId, wallet, buyerWallet: deal.buyer_wallet }, { dealId, actorWallet: wallet, severity: 'warn' });
      return NextResponse.json({ error: 'Unauthorized: Only the buyer can release funds' }, { status: 403 });
    }

    // 3b. STATE MACHINE GUARD (mirrors the DB trigger; fails fast)
    assertDealTransition(deal.status, 'Released');

    // 4. ATOMIC UPDATE (Server-side atomic update using WHERE clause)
    const { data: updatedDeal, error: updateError } = await supabaseAdmin!
      .from('deals')
      .update({ status: 'Released' })
      .eq('safe_link_id', dealId)
      .eq('status', 'Funded')
      .select('id, item_name, price_naira, service_fee, vendor_wallet, buyer_wallet')
      .single();

    if (updateError || !updatedDeal) {
      await logSecurityEvent(supabaseAdmin, 'release_update_failed', { dealId, wallet, reason: updateError?.message ?? 'No updated deal' }, { dealId, actorWallet: wallet, severity: 'error' });
      return NextResponse.json({ error: 'Update failed. Deal may not be in Funded state.' }, { status: 400 });
    }

    await logSecurityEvent(supabaseAdmin, 'release_completed', { dealId, wallet }, { dealId, actorWallet: wallet, severity: 'info' });

    // Fetch vendor profile ID
    if (updatedDeal.vendor_wallet) {
      const { data: vendorProfile } = await supabaseAdmin!
        .from('profiles')
        .select('id')
        .ilike('wallet_address', updatedDeal.vendor_wallet)
        .maybeSingle();

      if (vendorProfile?.id) {
        NotificationService.sendToUser(vendorProfile.id, 'deal.released', {
          dealId,
          itemName: updatedDeal.item_name,
          price: updatedDeal.price_naira,
        }).catch((err) => console.error('Release notification failed:', err));
      }
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Release API Error:", err);
    if (err instanceof Error) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    return NextResponse.json({ error: 'Internal server error' }, { status: 400 });
  }
}
