import { NextRequest } from 'next/server';

/**
 * Trusted client-IP extraction for rate limiting and audit logging.
 *
 * SECURITY: `x-real-ip` is set by the reverse proxy / edge platform (e.g. Vercel)
 * and cannot be spoofed by end users. `x-forwarded-for` can contain
 * client-controlled entries, so only its FIRST entry is used as a fallback,
 * and it should only be trusted when a trusted proxy is in front of the app.
 */
export function getClientIp(req: NextRequest): string {
  const realIp = req.headers.get('x-real-ip');
  if (realIp) return realIp.trim();

  const forwardedFor = req.headers.get('x-forwarded-for');
  if (forwardedFor) {
    const firstIp = forwardedFor.split(',')[0]?.trim();
    if (firstIp) return firstIp;
  }

  return 'unknown';
}
