import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce } from '@/lib/security';
import { client } from '@/lib/thirdweb';
import { NotificationService } from '@/lib/notifications';
import { assertDealTransition } from '@/lib/escrow';

async function verifyAdminCaller(req: NextRequest): Promise<{ authorized: boolean }> {
  const authHeader = req.headers.get('x-agent-auth');
  if (!authHeader) return { authorized: false };

  let authData: { wallet?: string; signature?: string; message?: string };
  try {
    authData = JSON.parse(authHeader);
  } catch {
    return { authorized: false };
  }

  const { wallet, signature, message } = authData;
  if (!wallet || !signature || !message) return { authorized: false };

  // Message must be: KOVA_ADMIN_RESOLVE:${timestamp}:${nonce}
  const parts = message.split(':');
  if (parts[0] !== 'KOVA_ADMIN_RESOLVE') return { authorized: false };
  const ts = parseInt(parts[1], 10);
  if (isNaN(ts) || Date.now() - ts > 5 * 60 * 1000) return { authorized: false };
  const nonce = parts.slice(2).join(':');
  if (!nonce) return { authorized: false };

  const isValid = await verifySignature({ client, address: wallet, signature, message });
  if (!isValid) return { authorized: false };

  // P0.2: NONCE REPLAY PROTECTION
  const nonceResult = await consumeNonce(supabaseAdmin, nonce);
  if (!nonceResult.ok) return { authorized: false };

  // Double-check role in DB
  const { data: profile, error: profileError } = await supabaseAdmin!
    .from('profiles')
    .select('role')
    .eq('wallet_address', wallet.toLowerCase())
    .maybeSingle();

  if (profileError) return { authorized: false };
  return { authorized: profile?.role === 'admin' };
}

export async function POST(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'verify-admin');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429 });
  }

  const { authorized } = await verifyAdminCaller(req);
  if (!authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  try {
    const { disputeId, dealId, status, adminNotes, winnerId } = await req.json();

    if (!disputeId || !dealId || !['Released', 'Refunded'].includes(status)) {
      return NextResponse.json({ error: 'Missing or invalid fields' }, { status: 400 });
    }

    // ── GUARD: state machine (Disputed → Released | Refunded only) ─
    const { data: currentDeal, error: dealFetchError } = await supabaseAdmin!
      .from('deals')
      .select('id, status')
      .eq('id', dealId)
      .maybeSingle();

    if (dealFetchError || !currentDeal) {
      return NextResponse.json({ error: 'Deal not found' }, { status: 404 });
    }

    assertDealTransition(currentDeal.status, status);

    // ── GUARD: Only update deals that are in 'Disputed' status (prevent stale updates) ─
    const [dealResult, disputeResult] = await Promise.all([
      supabaseAdmin!
        .from('deals')
        .update({ status })
        .eq('id', dealId)
        .eq('status', 'Disputed') // SECURITY: Prevent race condition / stale updates
        .select('id, safe_link_id, item_name, vendor_wallet, buyer_wallet'),
      supabaseAdmin!
        .from('disputes')
        .update({ status: 'Resolved' as const, admin_notes: adminNotes || '', winner_id: winnerId ?? null })
        .eq('id', disputeId)
        .eq('status', 'Open') // SECURITY: Only resolve open disputes
        .select('id, reason'),
    ]);

    if (dealResult.error || disputeResult.error) {
      console.error('Resolve dispute DB error:', dealResult.error, disputeResult.error);
      return NextResponse.json({ error: 'Database update failed' }, { status: 500 });
    }

    // Verify both rows were actually updated — prevents stale/already-resolved disputes
    const dealUpdated = (dealResult.data?.length ?? 0) > 0;
    const disputeUpdated = (disputeResult.data?.length ?? 0) > 0;

    if (!dealUpdated || !disputeUpdated) {
      return NextResponse.json({ error: 'Deal or dispute not in expected state' }, { status: 409 });
    }

    const deal = dealResult.data[0];

    try {
      const walletsToFetch = [deal.buyer_wallet, deal.vendor_wallet].filter(Boolean);
      if (walletsToFetch.length > 0) {
        const { data: profiles } = await supabaseAdmin!
          .from('profiles')
          .select('id, wallet_address')
          .in('wallet_address', walletsToFetch);

        if (profiles) {
          const winnerWallet = winnerId === deal.buyer_wallet ? deal.buyer_wallet : deal.vendor_wallet;
          for (const p of profiles) {
            NotificationService.sendToUser(p.id, 'dispute.resolved', {
              dealId: deal.safe_link_id,
              itemName: deal.item_name,
              verdict: status,
              winnerWallet: winnerId ? winnerWallet : 'N/A',
              adminNotes: adminNotes || 'No notes provided',
            }).catch(err => console.error('[Dispute] Notification error:', err));
          }
        }
      }
    } catch (err) {
      console.error('[Dispute] Failed to send notifications:', err);
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    console.error('Resolve dispute error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}