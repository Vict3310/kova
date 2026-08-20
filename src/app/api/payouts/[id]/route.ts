import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  if (!id || id.length !== 36) {
    return NextResponse.json({ error: 'Invalid payout id' }, { status: 400 });
  }

  try {
    const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    await checkRateLimit(clientIp, 'default');

    const { data: payout, error } = await supabaseAdmin!
      .from('payouts')
      .select('id, profile_id, amount_naira, bank_name, account_number, account_name, status, reference, provider, error_message, completed_at, created_at')
      .eq('id', id)
      .single();

    if (error || !payout) {
      return NextResponse.json({ error: 'Payout not found' }, { status: 404 });
    }

    // ── AUTHZ: user can only see their own payouts; admins see all ───────
    const authWallet = req.headers.get('x-wallet')?.toLowerCase();
    const authMessage = req.headers.get('x-message') as string | null;
    const authSignature = req.headers.get('x-signature') as string | null;

    if (authWallet && authMessage && authSignature) {
      const isValid = await verifySignature({ address: authWallet, signature: authSignature, message: authMessage });
      if (isValid) {
        // Wallet owns a profile — check if it is admin
        const { data: profile } = await supabaseAdmin!
          .from('profiles')
          .select('role')
          .eq('wallet_address', authWallet)
          .maybeSingle();

        if (profile?.role === 'admin') {
          // Admin sees everything
          return NextResponse.json({ payout });
        }

        // Non-admin: check if payout belongs to their profile
        const { data: userProfile } = await supabaseAdmin!
          .from('profiles')
          .select('id')
          .eq('wallet_address', authWallet)
          .single();

        if (userProfile && payout.profile_id === userProfile.id) {
          return NextResponse.json({ payout });
        }
      }
    }

    // Fallback: reject if unauthenticated (or if wallet doesn't own payout)
    return NextResponse.json({ error: 'Payout not found' }, { status: 404 });
  } catch (err: unknown) {
    console.error('Payout GET error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
