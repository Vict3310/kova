import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { NotificationService } from '@/lib/notifications';

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  if (!id || id.length !== 36) {
    return NextResponse.json({ error: 'Invalid payout id' }, { status: 400 });
  }

  try {
    const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    const rateCheck = await checkRateLimit(clientIp, 'verify-admin');
    if (!rateCheck.allowed) {
      return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
    }

    const { status, reference, error_message } = await req.json();

    if (!status || !['Processing', 'Completed', 'Failed', 'Refunded'].includes(status)) {
      return NextResponse.json({ error: 'Invalid status' }, { status: 400 });
    }

    // ── AUTHZ: verify admin via header-based auth ────────────────────────
    const authHeader = req.headers.get('x-agent-auth');
    if (!authHeader) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    let authData: { wallet: string; signature: string; message: string };
    try {
      authData = JSON.parse(authHeader);
    } catch {
      return NextResponse.json({ error: 'Invalid auth header' }, { status: 403 });
    }

    const { wallet, signature, message } = authData;
    if (!wallet || !signature || !message) {
      return NextResponse.json({ error: 'Missing auth fields' }, { status: 403 });
    }

    // Verify message format: PAYOUT_UPDATE:${timestamp}
    const parts = message.split(':');
    if (parts[0] !== 'PAYOUT_UPDATE') {
      return NextResponse.json({ error: 'Invalid message format' }, { status: 403 });
    }
    const ts = parseInt(parts[1], 10);
    if (isNaN(ts) || Date.now() - ts > 5 * 60 * 1000) {
      return NextResponse.json({ error: 'Signature expired' }, { status: 401 });
    }

    const isValid = await verifySignature({ address: wallet.toLowerCase(), signature, message });
    if (!isValid) {
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
    }

    // Verify profile has admin role
    const { data: profile, error: profileError } = await supabaseAdmin!
      .from('profiles')
      .select('role')
      .eq('wallet_address', wallet.toLowerCase())
      .maybeSingle();

    if (profileError || !profile || profile.role !== 'admin') {
      return NextResponse.json({ error: 'Unauthorized: admin role required' }, { status: 403 });
    }

    // ── UPDATE PAYOUT ────────────────────────────────────────────────────
    const { data, error } = await supabaseAdmin!
      .from('payouts')
      .update({
        status,
        reference: reference ?? null,
        error_message: error_message ?? null,
        completed_at: status === 'Completed' ? new Date().toISOString() : null,
      })
      .eq('id', id)
      .select('id, amount_naira, status, created_at, reference, error_message, profile_id, bank_name')
      .single();

    if (error) {
      console.error('Payout update error:', error);
      return NextResponse.json({ error: 'Failed to update payout' }, { status: 500 });
    }

    if (data.profile_id) {
      if (status === 'Completed') {
        NotificationService.sendToUser(data.profile_id, 'payout.completed', {
          amount: data.amount_naira,
          reference: data.reference || 'N/A',
        }).catch(err => console.error('[Payout Admin] Notification error:', err));
      } else if (status === 'Failed') {
        NotificationService.sendToUser(data.profile_id, 'payout.failed', {
          amount: data.amount_naira,
          reason: data.error_message || 'Bank transfer failed',
        }).catch(err => console.error('[Payout Admin] Notification error:', err));
      }
    }

    return NextResponse.json({ payout: data });
  } catch (err: unknown) {
    console.error('Payout admin update error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
