import { getClientIp } from '@/lib/request';

import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from "thirdweb/auth";
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce } from '@/lib/security';
import { verifyMultisigAdminSignature, isMultisigSigner } from '@/lib/multisig';
import { client } from '@/lib/thirdweb';

const ADMIN_WALLET = process.env.ADMIN_WALLET?.toLowerCase();
const MULTISIG_ENABLED = process.env.MULTISIG_ENABLED === 'true';

export async function POST(req: NextRequest) {
  try {
    // ── RATE LIMIT ──────────────────────────────────────────────────────
    const clientIp = getClientIp(req);
    const rateCheck = await checkRateLimit(clientIp, "verify-admin");
    if (!rateCheck.allowed) {
      return NextResponse.json({ error: "Rate limit exceeded. Try again later." }, { status: 429 });
    }

    const { wallet, signature, message } = await req.json();

    // SECURITY: uniform rejection responses — never reveal WHICH check failed
    // (prevents attackers from probing valid admin wallets / message formats).
    if (!wallet || !signature || !message) {
      return NextResponse.json({ isAdmin: false, error: 'Unauthorized' }, { status: 403 });
    }

    // Enforce message format: ADMIN_LOGIN:${timestamp}:${nonce}
    const messageParts = message.split(":");
    if (messageParts[0] !== "ADMIN_LOGIN") {
      return NextResponse.json({ isAdmin: false, error: 'Unauthorized' }, { status: 403 });
    }
    const timestamp = parseInt(messageParts[1], 10);
    if (isNaN(timestamp) || Date.now() - timestamp > 5 * 60 * 1000) {
      return NextResponse.json({ isAdmin: false, error: 'Unauthorized' }, { status: 403 });
    }
    const nonce = messageParts[2];
    if (!nonce) {
      return NextResponse.json({ isAdmin: false, error: 'Unauthorized' }, { status: 403 });
    }

    let isAdmin = false;
    let verificationResult;

    if (MULTISIG_ENABLED) {
      // 1. MULTI-SIG VERIFICATION
      verificationResult = await verifyMultisigAdminSignature(wallet, signature, message);

      if (verificationResult.isValid) {
        // Check if wallet is a confirmed signer of the multisig
        const isSigner = await isMultisigSigner(wallet);

        if (isSigner) {
          // Verify role in database
          const { data: profile, error: dbError } = await supabaseAdmin!
            .from('profiles')
            .select('role')
            .eq('wallet_address', wallet.toLowerCase())
            .maybeSingle();

          if (!dbError && profile && profile.role === 'admin') {
            isAdmin = true;
          }
        }
      }
    } else {
      // 1. LEGACY HARDCODED WALLET AUDIT (fallback for non-multisig setups)
      if (!ADMIN_WALLET || wallet.toLowerCase() !== ADMIN_WALLET) {
        return NextResponse.json({ isAdmin: false, error: 'Unauthorized' }, { status: 403 });
      }

      // 2. CRYPTOGRAPHIC SIGNATURE CHECK
      const isValidSignature = await verifySignature({
        client,
        address: wallet,
        signature,
        message,
      });

      if (!isValidSignature) {
        return NextResponse.json({ isAdmin: false, error: 'Unauthorized' }, { status: 403 });
      }

      // 3. DATABASE PROFILE ROLE AUDIT: Verify role = 'admin' in Supabase Postgres layer
      const { data: profile, error: dbError } = await supabaseAdmin!
        .from('profiles')
        .select('role')
        .eq('wallet_address', wallet.toLowerCase())
        .maybeSingle();

      if (!dbError && profile && profile.role === 'admin') {
        isAdmin = true;
      }
    }

    if (!isAdmin) {
      // Uniform rejection — no detail about which layer failed
      return NextResponse.json({ isAdmin: false, error: 'Unauthorized' }, { status: 403 });
    }

    const nonceResult = await consumeNonce(supabaseAdmin, nonce);
    if (!nonceResult.ok) {
      return NextResponse.json({ isAdmin: false, error: 'Unauthorized' }, { status: 403 });
    }

    return NextResponse.json({
      isAdmin: true,
      multisigEnabled: MULTISIG_ENABLED,
      ...(MULTISIG_ENABLED && verificationResult && { multisigDetails: verificationResult })
    });
  } catch (err) {
    console.error("Admin Verification Error:", err);
    return NextResponse.json({ error: 'Verification failed' }, { status: 500 });
  }
}
