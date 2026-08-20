import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce, isSignedMessageExpired, parseSignedMessage } from '@/lib/security';
import { client } from '@/lib/thirdweb';

const ETH_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

export async function POST(req: NextRequest) {
  try {
    // ── 0. RATE LIMIT ─────────────────────────────────────────────────────
    const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
      || req.headers.get('x-real-ip')
      || 'unknown';
    const rateCheck = await checkRateLimit(clientIp, 'onboarding');
    if (!rateCheck.allowed) {
      return NextResponse.json(
        { error: 'Too many requests. Try again later.', resetTime: rateCheck.resetTime },
        { status: 429 }
      );
    }

    // ── 1. PARSE & VALIDATE INPUT ─────────────────────────────────────────
    const { wallet_address, full_name, phone_number, signature, message } = await req.json();

    if (!wallet_address) {
      return NextResponse.json({ error: 'Wallet address is required' }, { status: 400 });
    }

    // Validate Ethereum address format
    if (!ETH_ADDRESS_RE.test(wallet_address)) {
      return NextResponse.json({ error: 'Invalid wallet address format' }, { status: 400 });
    }

    const normalizedWallet = wallet_address.toLowerCase();

    // Service role key runtime guard
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY === 'dummy-key-for-build') {
      console.error('SUPABASE_SERVICE_ROLE_KEY is not configured');
      return NextResponse.json({ error: 'Service configuration error' }, { status: 500 });
    }

    // ── 2. VERIFY WALLET OWNERSHIP ────────────────────────────────────────
    // Require signature proof that the caller owns this wallet (prevents
    // registration of wallets the caller does not control).
    if (!signature || !message) {
      return NextResponse.json({ error: 'Signature and message are required for wallet verification' }, { status: 400 });
    }

    // Validate message has a nonce/timestamp to prevent replay attacks
    const parsedMessage = parseSignedMessage(message);
    if (!parsedMessage?.nonce || !parsedMessage.timestamp || isSignedMessageExpired(parsedMessage.timestamp)) {
      return NextResponse.json({ error: 'Signature expired. Please try again.' }, { status: 401 });
    }

    const isValid = await verifySignature({
      client,
      address: wallet_address,
      signature,
      message,
    });

    if (!isValid) {
      return NextResponse.json({ error: 'Invalid signature: wallet ownership verification failed' }, { status: 401 });
    }

    // P0.2: NONCE REPLAY PROTECTION — persist the nonce so it cannot be reused
    const nonceResult = await consumeNonce(supabaseAdmin, parsedMessage.nonce);
    if (!nonceResult.ok) {
      return NextResponse.json({ error: nonceResult.error || 'Nonce already used. Please try again.' }, { status: nonceResult.duplicate ? 400 : 500 });
    }

    // ── 3. CHECK IF PROFILE ALREADY EXISTS ───────────────────────────────
    // If the profile exists, skip auth user creation and just update the profile.
    const { data: existingProfile } = await supabaseAdmin!
      .from('profiles')
      .select('id, role')
      .eq('wallet_address', normalizedWallet)
      .maybeSingle();

    if (existingProfile?.id) {
      // ── EXISTING USER: update name + phone only, never touch role ────────
      const { data, error } = await supabaseAdmin!
        .from('profiles')
        .update({ full_name, phone_number })
        .eq('id', existingProfile.id)
        .select()
        .single();

      if (error) {
        console.error('Profile Update Error:', error);
        return NextResponse.json({ error: 'Failed to update profile.' }, { status: 500 });
      }
      return NextResponse.json({ success: true, profile: data });
    }

    // ── 4. NEW USER: CREATE SUPABASE AUTH USER ────────────────────────────
    const email = `${normalizedWallet}@safetrade.internal`;
    let userId: string;

    try {
      const createResult = await Promise.race([
        supabaseAdmin!.auth.admin.createUser({
          email,
          email_confirm: true,
          user_metadata: { wallet_address: normalizedWallet },
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Auth service timed out')), 8000)
        ),
      ]);

      const authUser = createResult.data.user;
      if (!authUser) {
        console.error('createUser returned no user data');
        return NextResponse.json(
          { error: 'An unexpected error occurred. Please try again.' },
          { status: 500 }
        );
      }
      userId = authUser.id;
    } catch (createErr: unknown) {
      const createMessage = createErr instanceof Error ? createErr.message : '';

      // If the auth user already exists (duplicate call or orphaned from
      // a previous failed attempt), look it up and reuse their ID.
      if (createMessage.includes('already been registered') || createMessage.includes('already exists')) {
        const { data: orphanProfile } = await supabaseAdmin!
          .from('profiles')
          .select('id')
          .eq('wallet_address', normalizedWallet)
          .maybeSingle();

        if (orphanProfile?.id) {
          userId = orphanProfile.id;
        } else {
          // Profile doesn't exist yet — query auth by email (bounded single
          // page, avoid unbounded listUsers pagination across the whole table).
          const { data: usersPage } = await supabaseAdmin!.auth.admin.listUsers({ page: 1, perPage: 1000 });
          const userByEmail = usersPage?.users?.find(u => u.email?.toLowerCase() === email.toLowerCase());
          if (userByEmail) {
            userId = userByEmail.id;
          } else {
            console.error('Orphaned auth user detected but could not resolve:', createErr);
            return NextResponse.json(
              { error: 'An unexpected error occurred. Please try again.' },
              { status: 500 }
            );
          }
        }
      } else {
        console.error('Supabase Auth User Creation Error:', createErr);
        return NextResponse.json(
          { error: createMessage === 'Auth service timed out'
            ? 'Authentication service is temporarily unavailable. Please try again.'
            : 'An unexpected error occurred. Please try again.' },
          { status: createMessage === 'Auth service timed out' ? 504 : 500 }
        );
      }
    }

    // ── 5. INSERT PROFILE (new user only) ────────────────────────────────
    const { data, error } = await supabaseAdmin!
      .from('profiles')
      .insert({
        id: userId,
        wallet_address: normalizedWallet,
        full_name,
        phone_number,
        role: 'client',
      })
      .select()
      .single();

    if (error) {
      console.error('Admin Upsert Error:', error);
      // Return a generic message — never leak internal DB details to the client.
      if (error.code === '23505') {
        return NextResponse.json(
          { error: 'Account could not be created. The provided information conflicts with an existing account.' },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { error: 'An unexpected error occurred while saving your profile.' },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, profile: data });
  } catch (err: unknown) {
    console.error('Onboarding API Error:', err);
    return NextResponse.json(
      { error: 'An unexpected error occurred. Please try again.' },
      { status: 500 }
    );
  }
}