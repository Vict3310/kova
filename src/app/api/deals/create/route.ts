import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce, isSignedMessageExpired, logSecurityEvent, parseSignedMessage } from '@/lib/security';
import { SERVICE_FEE_PERCENT, MAX_SERVICE_FEE_NAIRA } from '@/lib/constants';

const ETH_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

// Input validation helpers
function sanitizeString(input: string, maxLength: number): string {
  // Remove control characters and dangerous patterns
  const sanitized = input.replace(/[\x00-\x1F\x7F]/g, '').trim().substring(0, maxLength);
  return sanitized;
}

function isValidDecimal(value: unknown, min: number, max: number): boolean {
  const num = typeof value === 'number' ? value : parseFloat(String(value));
  return !isNaN(num) && isFinite(num) && num >= min && num <= max;
}

export async function POST(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'deal-create');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded. Try again later.' }, { status: 429 });
  }

  try {
    const body = await req.json();
    const {
      item_name, price_celo, price_naira, payout_naira,
      safe_link_id, qr_code_secret, vendor_wallet, vendor_id,
      signature, message,
    } = body;

    // ── 0. REQUIRED FIELDS ───────────────────────────────────────────────
    if (!item_name || !price_naira || !vendor_wallet || !vendor_id || !safe_link_id || !signature || !message) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    // ── 1. INPUT VALIDATION ──────────────────────────────────────────────
    // Validate Ethereum address format
    if (!ETH_ADDRESS_RE.test(vendor_wallet)) {
      return NextResponse.json({ error: 'Invalid vendor wallet address' }, { status: 400 });
    }

    // Validate numeric fields with safe ranges
    const MAX_PRICE_NAIRA = 10_000_000_000; // ₦10B
    const MAX_PRICE_CELO = 1_000_000;

    if (!isValidDecimal(price_naira, 0.01, MAX_PRICE_NAIRA)) {
      return NextResponse.json({ error: 'Invalid price_naira: must be a positive number' }, { status: 400 });
    }
    if (!isValidDecimal(price_celo, 0.001, MAX_PRICE_CELO)) {
      return NextResponse.json({ error: 'Invalid price_celo: must be a positive number' }, { status: 400 });
    }

    // ── SERVER-SIDE FEE COMPUTATION ─────────────────────────────────────
    // The client-supplied service_fee / payout_naira are IGNORED — a vendor
    // must never be able to set their own fee. Both are derived from
    // price_naira on the server so they are always internally consistent.
    const computedServiceFee = Math.min(Math.round(Number(price_naira) * SERVICE_FEE_PERCENT * 100) / 100, MAX_SERVICE_FEE_NAIRA);
    const computedPayoutNaira = Math.max(0, Number(price_naira) - computedServiceFee);

    // Accept a client-sent payout only if it matches the server computation
    // (tolerance of 1 kobo for float drift); otherwise reject.
    const clientPayout = Number(payout_naira);
    if (isValidDecimal(clientPayout, 0, MAX_PRICE_NAIRA) && Math.abs(clientPayout - computedPayoutNaira) > 0.01) {
      return NextResponse.json({ error: 'payout_naira does not match the server-computed payout' }, { status: 400 });
    }
    if (clientPayout > Number(price_naira) + 0.01) {
      return NextResponse.json({ error: 'payout_naira cannot exceed price_naira' }, { status: 400 });
    }

    // Validate safe_link_id format (UUID-like)
    if (typeof safe_link_id !== 'string' || safe_link_id.length < 6 || safe_link_id.length > 64) {
      return NextResponse.json({ error: 'Invalid safe_link_id format' }, { status: 400 });
    }

    // Sanitize string fields
    const sanitizedItemName = sanitizeString(item_name, 256);
    const sanitizedQrCodeSecret = qr_code_secret ? sanitizeString(qr_code_secret, 256) : undefined;

    if (!sanitizedItemName) {
      return NextResponse.json({ error: 'Item name is required and cannot contain only whitespace' }, { status: 400 });
    }

    // ── 2. VERIFY CALLER OWNS THE WALLET via signature ───────────────────
    const parsed = parseSignedMessage(message);
    if (!parsed?.nonce || !parsed.timestamp || isSignedMessageExpired(parsed.timestamp)) {
      return NextResponse.json({ error: 'Signature expired' }, { status: 401 });
    }

    // P0.2: NONCE REPLAY PROTECTION — prevent same nonce from being reused
    // The nonce format is "RELEASE:{dealId}:{randomNonce}" for deal creation.
    // We store it in used_nonces to prevent replay attacks.
    const nonce = parsed.nonce;

    const isValid = await verifySignature({ address: vendor_wallet, signature, message });
    if (!isValid) {
      await logSecurityEvent(supabaseAdmin, 'deal_create_signature_rejected', { vendorWallet: vendor_wallet, nonce }, { actorWallet: vendor_wallet, severity: 'warn' });
      return NextResponse.json({ error: 'Invalid signature: wallet ownership verification failed' }, { status: 401 });
    }

    const nonceResult = await consumeNonce(supabaseAdmin, nonce);
    if (!nonceResult.ok) {
      await logSecurityEvent(supabaseAdmin, 'deal_create_nonce_rejected', { vendorWallet: vendor_wallet, nonce, reason: nonceResult.error }, { actorWallet: vendor_wallet, severity: 'warn' });
      return NextResponse.json({ error: nonceResult.error || 'Nonce already used. Please try again.' }, { status: nonceResult.duplicate ? 400 : 500 });
    }

    // ── 3. Confirm vendor_id belongs to this wallet in the DB ────────────
    const { data: profile, error: profileError } = await supabaseAdmin!
      .from('profiles')
      .select('id')
      .eq('id', vendor_id)
      .eq('wallet_address', vendor_wallet.toLowerCase())
      .single();

    if (profileError || !profile) {
      return NextResponse.json({ error: 'Vendor identity mismatch' }, { status: 403 });
    }

    // ── 4. Server-side cooldown: max 1 deal per wallet per 30 seconds ────
    // (skipped for `restore: true` — client-side undo after a deletion)
    const isRestore = body.restore === true;
    if (!isRestore) {
      const cooldownWindow = new Date(Date.now() - 30_000).toISOString();
      const { count } = await supabaseAdmin!
        .from('deals')
        .select('id', { count: 'exact', head: true })
        .eq('vendor_wallet', vendor_wallet.toLowerCase())
        .gte('created_at', cooldownWindow);

      if ((count ?? 0) > 0) {
        return NextResponse.json({ error: 'Please wait 30 seconds between deal creations.' }, { status: 429 });
      }
    }

    // ── 5. INSERT DEAL ───────────────────────────────────────────────────
    const { data, error } = await supabaseAdmin!
      .from('deals')
      .insert({
        item_name: sanitizedItemName,
        price_celo: Number(price_celo),
        price_naira: Number(price_naira),
        service_fee: computedServiceFee,
        payout_naira: computedPayoutNaira,
        safe_link_id,
        qr_code_secret: sanitizedQrCodeSecret ?? null,
        vendor_wallet: vendor_wallet.toLowerCase(),
        vendor_id,
        status: 'Pending',
      })
      .select('id, safe_link_id')
      .single();

    if (error) {
      console.error('Deal insert error:', error);
      await logSecurityEvent(supabaseAdmin, 'deal_create_insert_failed', { vendorWallet: vendor_wallet, safeLinkId: safe_link_id, error: String(error.message) }, { actorWallet: vendor_wallet, severity: 'error' });
      return NextResponse.json({ error: 'Failed to create deal' }, { status: 400 });
    }

    await logSecurityEvent(supabaseAdmin, 'deal_create_completed', { vendorWallet: vendor_wallet, safeLinkId: safe_link_id }, { actorWallet: vendor_wallet, severity: 'info' });
    return NextResponse.json({ success: true, deal: data });
  } catch (err: unknown) {
    console.error('Deal create error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}