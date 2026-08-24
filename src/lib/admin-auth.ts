/**
 * Shared admin authentication for x-agent-auth protected endpoints.
 *
 * SECURITY MODEL:
 * 1. Message format: `${prefix}:${timestamp}:${nonce}` where nonce MUST be
 *    `${random}.${requestBinding}` — this binds the signature to the exact
 *    HTTP request (method + path + query + body), preventing a captured or
 *    replayed header from being reused against a different action/endpoint.
 * 2. Signature is verified with thirdweb against the claimed wallet.
 * 3. Nonce is consumed server-side (single-use) — no replays within the window.
 * 4. Caller's DB profile must have role='admin'.
 *
 * Client-side counterpart: src/lib/admin-signing.ts (buildAgentAuthHeader).
 */

import { createHash, timingSafeEqual } from 'crypto';
import { NextRequest } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { consumeNonce } from '@/lib/security';
import { client } from '@/lib/thirdweb';

export interface AdminAuthResult {
  authorized: boolean;
  wallet?: string;
  reason?: string;
}

/** Constant-time string equality (returns false on length mismatch). */
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  try {
    return timingSafeEqual(ab, bb);
  } catch {
    return false;
  }
}

/**
 * Compute the request-binding hash a caller must embed in their nonce:
 * sha256(`${METHOD}:${pathname}${search}:${rawBody ?? ''}`)
 */
export function computeRequestBinding(req: NextRequest, rawBody?: string | null): string {
  const url = new URL(req.url);
  return createHash('sha256')
    .update(`${req.method}:${url.pathname}${url.search}:${rawBody ?? ''}`)
    .digest('hex');
}

/**
 * Verify an admin caller via the x-agent-auth header.
 *
 * @param req     Incoming request
 * @param prefix  Expected message prefix, e.g. 'ADMIN_ANALYTICS'
 * @param rawBody Raw request body string for POST/PUT (pass req.text() result).
 *                Omit for GET/DELETE (binding covers method+path+query only).
 */
export async function verifyAdminAuth(
  req: NextRequest,
  { prefix, rawBody }: { prefix: string; rawBody?: string | null }
): Promise<AdminAuthResult> {
  const authHeader = req.headers.get('x-agent-auth');
  if (!authHeader) return { authorized: false, reason: 'Missing x-agent-auth header' };

  let authData: { wallet?: string; signature?: string; message?: string };
  try {
    authData = JSON.parse(authHeader);
  } catch {
    return { authorized: false, reason: 'Invalid JSON in x-agent-auth header' };
  }

  const { wallet, signature, message } = authData;
  if (!wallet || !signature || !message || typeof wallet !== 'string') {
    return { authorized: false, reason: 'Missing wallet, signature, or message' };
  }

  // ── 1. Message format & freshness ────────────────────────────────────
  // Format: ${prefix}:${timestamp}:${random}.${requestBinding}
  const parts = message.split(':');
  if (parts[0] !== prefix) return { authorized: false, reason: 'Invalid message prefix' };

  const timestamp = parseInt(parts[1], 10);
  if (isNaN(timestamp) || Date.now() - timestamp > 5 * 60 * 1000 || Date.now() - timestamp < -30_000) {
    return { authorized: false, reason: 'Signature expired' };
  }

  const nonce = parts.slice(2).join(':'); // tolerate ':' inside random/binding
  const dotIndex = nonce.indexOf('.');
  if (dotIndex <= 0 || dotIndex === nonce.length - 1) {
    return { authorized: false, reason: 'Invalid nonce format' };
  }
  const providedBinding = nonce.slice(dotIndex + 1);

  // ── 2. Request binding — signature is useless for any other request ──
  const expectedBinding = computeRequestBinding(req, rawBody);
  if (!safeEqual(providedBinding, expectedBinding)) {
    return { authorized: false, reason: 'Request binding mismatch' };
  }

  // ── 3. Wallet ownership ──────────────────────────────────────────────
  const isValid = await verifySignature({ client, address: wallet.toLowerCase(), signature, message });
  if (!isValid) return { authorized: false, reason: 'Invalid signature' };

  // ── 4. Single-use nonce (replay protection) ──────────────────────────
  const nonceResult = await consumeNonce(supabaseAdmin, nonce);
  if (!nonceResult.ok) {
    return { authorized: false, reason: nonceResult.error || 'Nonce already used' };
  }

  // ── 5. DB role audit ─────────────────────────────────────────────────
  const { data: profile } = await supabaseAdmin!
    .from('profiles')
    .select('role')
    .eq('wallet_address', wallet.toLowerCase())
    .maybeSingle();

  if (!profile || profile.role !== 'admin') {
    return { authorized: false, reason: 'Wallet is not an admin' };
  }

  return { authorized: true, wallet: wallet.toLowerCase() };
}
