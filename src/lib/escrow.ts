/**
 * Escrow state machine + input sanitizers.
 *
 * The authoritative enforcement of the deal status machine lives in the DB
 * trigger `enforce_deal_status_transitions` (migrations/security_hardening_v4.sql).
 * These helpers keep the API layer honest so routes fail fast with clear
 * errors instead of relying on the trigger alone.
 */

export type DealStatusLiteral = 'Pending' | 'Funded' | 'Disputed' | 'Released' | 'Refunded' | 'Cancelled';

/**
 * The ONLY legal transitions. Mirrors the Solidity enum lifecycle:
 *   Pending → Funded → Released | Disputed → Released | Refunded
 */
export const ALLOWED_DEAL_TRANSITIONS: Record<DealStatusLiteral, readonly DealStatusLiteral[]> = {
  Pending: ['Funded', 'Disputed'],
  Funded: ['Released', 'Disputed', 'Refunded'],
  Disputed: ['Released', 'Refunded'],
  Released: [],
  Refunded: [],
  Cancelled: [],
};

export function isDealStatus(value: unknown): value is DealStatusLiteral {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(ALLOWED_DEAL_TRANSITIONS, value)
  );
}

/**
 * Guard: throws if `from -> to` is not in the state machine.
 * Use before ANY status mutation on a deal.
 */
export function assertDealTransition(from: string | null | undefined, to: string): void {
  if (!from) {
    throw new Error(`Illegal transition: missing current status -> ${to}`);
  }
  if (from === to) return; // no-op
  if (!isDealStatus(from) || !isDealStatus(to)) {
    throw new Error(`Illegal transition: unknown status "${from}" -> "${to}"`);
  }
  if (!ALLOWED_DEAL_TRANSITIONS[from].includes(to)) {
    throw new Error(`Illegal status transition: ${from} -> ${to}`);
  }
}

/**
 * Escape a user-supplied value before embedding it into a PostgREST
 * `.or()` / filter string. PostgREST parses filter values as JSON-ish
 * strings: backslashes and double quotes must be escaped, and the whole
 * value should be double-quoted. `%` is preserved so `ilike` patterns
 * can still be constructed around the literal.
 */
export function sanitizePostgrestValue(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');
}

/**
 * Build a safe `ilike` pattern for a search query: strips PostgREST
 * metacharacters from user input, caps length, wraps in % wildcards.
 */
export function sanitizeSearchPattern(query: string, maxLength = 100): string {
  const cleaned = query
    .replace(/[^\p{L}\p{N}\s._:\-@]/gu, '')
    .trim()
    .slice(0, maxLength);
  if (!cleaned) return '%';
  return `%${sanitizePostgrestValue(cleaned)}%`;
}

/**
 * Convert an arbitrary client-supplied naira amount to an integer kobo
 * value. Throws unless the input is a finite number in the allowed range.
 * All monetary arithmetic below this point must use integers (kobo).
 */
export function toKobo(value: unknown, opts: { min?: number; max?: number } = {}): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) {
    throw new Error('Invalid amount: must be a finite number');
  }
  const { min = 1, max = 100_000_000 } = opts;
  if (n < min || n > max) {
    throw new Error(`Invalid amount: must be between ₦${min} and ₦${max}`);
  }
  const kobo = Math.round(n * 100);
  if (!Number.isSafeInteger(kobo)) {
    throw new Error('Invalid amount: exceeds safe integer range');
  }
  return kobo;
}