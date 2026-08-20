import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';

/**
 * GET /api/payouts/history
 *
 * Returns the last 10 payouts for the authenticated user (wallet-header auth).
 * Admins see all payouts.
 *
 * Required headers:
 *   x-wallet   — wallet address
 *   x-message  — signed message
 *   x-signature — wallet signature
 */
export async function GET(req: NextRequest) {
  try {
    const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    await checkRateLimit(clientIp, 'default');

    const authWallet = req.headers.get('x-wallet')?.toLowerCase();
    const authMessage = req.headers.get('x-message') as string | null;
    const authSignature = req.headers.get('x-signature') as string | null;

    if (!authWallet || !authMessage || !authSignature) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const isValid = await verifySignature({ address: authWallet, signature: authSignature, message: authMessage });
    if (!isValid) {
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
    }

    // Resolve profile — check admin role
    const { data: profile } = await supabaseAdmin!
      .from('profiles')
      .select('id, role')
      .eq('wallet_address', authWallet)
      .maybeSingle();

    if (!profile) {
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
    }

    let query = supabaseAdmin!
      .from('payouts')
      .select('id, profile_id, amount_naira, status, reference, created_at, completed_at, error_message')
      .order('created_at', { ascending: false })
      .limit(10);

    // Non-admins only see their own payouts
    if (profile.role !== 'admin') {
      // Fetch user's profile_id first
      const { data: userProfile } = await supabaseAdmin!
        .from('profiles')
        .select('id')
        .eq('wallet_address', authWallet)
        .single();

      if (!userProfile) {
        return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
      }

      query = query.eq('profile_id', userProfile.id);
    }

    const { data: payouts, error } = await query;

    if (error) {
      console.error('Payout history fetch error:', error);
      return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }

    return NextResponse.json({ payouts });
  } catch (err: unknown) {
    console.error('Payout history error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
