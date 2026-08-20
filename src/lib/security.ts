import crypto from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

export interface SignedMessageEnvelope {
  nonce?: string;
  timestamp?: number;
}

export function constantTimeCompareStrings(left?: string, right?: string): boolean {
  if (typeof left !== 'string' || typeof right !== 'string') {
    return false;
  }

  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }

  try {
    return crypto.timingSafeEqual(leftBuffer, rightBuffer);
  } catch {
    return false;
  }
}

export function parseSignedMessage(message: string): SignedMessageEnvelope | null {
  if (typeof message !== 'string') {
    return null;
  }

  try {
    const parsed = JSON.parse(message) as SignedMessageEnvelope;
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }

    const { nonce, timestamp } = parsed;
    if (typeof nonce !== 'string' || typeof timestamp !== 'number') {
      return null;
    }

    return { nonce, timestamp };
  } catch {
    return null;
  }
}

export function isSignedMessageExpired(timestamp: number, maxAgeMs = 5 * 60 * 1000): boolean {
  return Number.isFinite(timestamp) && Date.now() - timestamp > maxAgeMs;
}

export async function consumeNonce(
  supabase: SupabaseClient | null | undefined,
  nonce: string,
): Promise<{ ok: boolean; duplicate?: boolean; error?: string }> {
  if (!supabase || !nonce) {
    return { ok: false, error: 'Nonce store is unavailable.' };
  }

  const { error } = await supabase.from('used_nonces').insert({ nonce, used_at: new Date().toISOString() });
  if (!error) {
    return { ok: true };
  }

  if ((error as { code?: string }).code === '23505' || (error as { message?: string }).message?.includes('duplicate')) {
    return { ok: false, duplicate: true, error: 'Nonce already used. Please try again.' };
  }

  return { ok: false, error: 'Failed to persist nonce.' };
}

export async function logSecurityEvent(
  supabase: SupabaseClient | null | undefined,
  event: string,
  details: Record<string, unknown> = {},
  options: { dealId?: string; actorWallet?: string; actorId?: string; severity?: 'info' | 'warn' | 'error' } = {}
): Promise<void> {
  if (!supabase) {
    console.warn(`[security] ${event}`, details);
    return;
  }

  try {
    await supabase.from('transaction_logs').insert({
      deal_id: options.dealId ?? null,
      actor_wallet: options.actorWallet ?? null,
      actor_id: options.actorId ?? null,
      metadata: {
        type: 'SECURITY_EVENT',
        event,
        severity: options.severity ?? 'info',
        ...details,
      },
    });
  } catch (err) {
    console.warn(`[security] ${event} logging failed`, err);
  }
}
