/**
 * KOVA Rate Limiting Middleware (Redis-Backed)
 * 
 * PRODUCTION READY: Uses Upstash Redis for distributed rate limiting across all Vercel edge instances.
 * 
 * SETUP:
 * 1. Create free Redis database at https://upstash.com
 * 2. Get UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN from dashboard
 * 3. Add both to your .env.local/.env.production
 * 
 * Fallback: If Redis is unavailable, falls back to in-memory limiter (same as before)
 * Sensitive endpoints (arbitrate, verify-admin) fail-closed when Redis is down.
 * Other endpoints continue with in-memory fallback to avoid cascading failures.
 */

import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

interface RateLimitEntry {
  count: number;
  resetTime: number;
}

// In-memory fallback (used when Redis is unavailable or during local development)
const limits = new Map<string, RateLimitEntry>();

// SECURITY/DoS: cap the fallback map so header-rotation floods can't grow it
// without bound. Map preserves insertion order, so evicting the first key is FIFO.
const MAX_RATE_LIMIT_ENTRIES = 10_000;

function trackEntry(key: string, entry: RateLimitEntry): void {
  // Re-insert to mark most-recently-used
  limits.delete(key);
  limits.set(key, entry);
  while (limits.size > MAX_RATE_LIMIT_ENTRIES) {
    const oldest = limits.keys().next().value;
    if (oldest === undefined) break;
    limits.delete(oldest);
  }
}

// Cleanup expired entries every 60 seconds
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of limits) {
    if (now > entry.resetTime) {
      limits.delete(key);
    }
  }
}, 60_000);

// Create Redis client lazily — no top-level await (illegal in Next.js API routes)
let redisClient: Redis | null = null;
let usingRedis = false;
let redisInitialized = false;

function getRedisClient(): Redis | null {
  if (redisInitialized) return redisClient;
  redisInitialized = true;

  if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
    try {
      redisClient = new Redis({
        url: process.env.UPSTASH_REDIS_REST_URL,
        token: process.env.UPSTASH_REDIS_REST_TOKEN,
      });
      usingRedis = true;
    } catch (error) {
      console.error('[RateLimiter] Failed to initialize Redis client:', error);
    }
  } else {
    console.warn('[RateLimiter] Redis credentials not found, using in-memory rate limiter');
  }

  return redisClient;
}

// Sensitive endpoints that must fail-closed when Redis is unavailable in production
// These endpoints protect against brute-force attacks and resource exhaustion
const SENSITIVE_ROUTES = ['arbitrate', 'release', 'verify-admin'];

export interface RateLimitConfig {
  windowMs: number;  // Time window in milliseconds
  maxRequests: number; // Max requests per window
}

// Pre-configured limits per route type
export const RATE_LIMITS: Record<string, RateLimitConfig> = {
  // Sensitive operations — strict limits
  "arbitrate": { windowMs: 60_000, maxRequests: 5 },      // 5/min for AI arbitration
  "release": { windowMs: 60_000, maxRequests: 10 },     // 10/min for fund release
  "verify-admin": { windowMs: 60_000, maxRequests: 10 },     // 10/min for admin verification

  // Webhooks — higher limits (Paystack sends multiple events)
  "paystack-webhook": { windowMs: 60_000, maxRequests: 100 },

  // Auth & onboarding
  "onboarding": { windowMs: 60_000, maxRequests: 5 },      // 5/min for onboarding
  "deal-create": { windowMs: 30_000, maxRequests: 2 },     // 2/30s for deal creation

  // Escrow actions
  "deal-fund": { windowMs: 60_000, maxRequests: 10 },      // 10/min for funding operations
  "dispute-evidence": { windowMs: 60_000, maxRequests: 10 }, // 10/min for evidence uploads

  // ALATPay (Wema Bank) direct-debit channel
  "alatpay-init": { windowMs: 60_000, maxRequests: 5 },    // 5/min OTP initiations
  "alatpay-validate": { windowMs: 60_000, maxRequests: 10 }, // 10/min OTP validations
  "alatpay-webhook": { windowMs: 60_000, maxRequests: 100 }, // webhook events

  // Payouts & notifications
  "payout-create": { windowMs: 60_000, maxRequests: 5 },   // 5/min for payout creation
  "notify-send": { windowMs: 60_000, maxRequests: 20 },    // 20/min for notifications

  // Admin dashboards
  "admin-metrics": { windowMs: 60_000, maxRequests: 20 },  // 20/min for admin metrics

  // Feedback forms and other public endpoints
  "feedback": { windowMs: 60_000, maxRequests: 20 },     // 20/min for feedback
  "feedback-submit": { windowMs: 60_000, maxRequests: 20 }, // 20/min for feedback submission

  // Default for unknown routes
  "default": { windowMs: 60_000, maxRequests: 30 },
};

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetTime: number;
  limit: number;
}

export async function checkRateLimit(
  identifier: string,
  routeType: string
): Promise<RateLimitResult> {
  const config = RATE_LIMITS[routeType] || RATE_LIMITS["default"];
  const isSensitive = SENSITIVE_ROUTES.includes(routeType);

  // Use Redis-backed rate limiter if available
  const activeRedis = getRedisClient();
  if (usingRedis && activeRedis) {
    try {
      const ratelimit = new Ratelimit({
        redis: activeRedis,
        limiter: Ratelimit.slidingWindow(config.maxRequests, `${config.windowMs / 1000}s`),
        analytics: true,
      });

      const result = await ratelimit.limit(identifier);

      return {
        allowed: result.success,
        remaining: Math.max(0, result.limit - result.remaining),
        resetTime: result.reset,
        limit: result.limit,
      };
    } catch (error) {
      console.error("[RateLimiter] Redis error during rate limit check:", error);
      // Redis is temporarily unavailable — fall through to fallback logic below
    }
  }

  // Redis unavailable — apply fallback strategy
  if (process.env.NODE_ENV === 'production' && isSensitive) {
    // Sensitive endpoints fail-closed to prevent brute-force attacks
    console.warn(
      `[RateLimiter] Redis unavailable, sensitive endpoint "${routeType}" rejecting request from ${identifier}`
    );
    return {
      allowed: false,
      remaining: 0,
      resetTime: Date.now() + config.windowMs,
      limit: config.maxRequests,
    };
  }

  // Non-sensitive endpoints fall back to in-memory rate limiting
  const now = Date.now();

  const existing = limits.get(identifier);

  if (!existing || now > existing.resetTime) {
    // New window
    trackEntry(identifier, {
      count: 1,
      resetTime: now + config.windowMs,
    });
    return {
      allowed: true,
      remaining: config.maxRequests - 1,
      resetTime: now + config.windowMs,
      limit: config.maxRequests,
    };
  }

  if (existing.count >= config.maxRequests) {
    // Rate limit exceeded
    return {
      allowed: false,
      remaining: 0,
      resetTime: existing.resetTime,
      limit: config.maxRequests,
    };
  }

  // Increment counter
  existing.count++;
  trackEntry(identifier, existing);
  return {
    allowed: true,
    remaining: config.maxRequests - existing.count,
    resetTime: existing.resetTime,
    limit: config.maxRequests,
  };
}

/**
 * Utility to get current Redis status (for health checks)
 */
export async function getRateLimiterStatus(): Promise<{ usingRedis: boolean; status: "ready" | "unavailable" }> {
  const activeRedis = getRedisClient();
  if (usingRedis && activeRedis) {
    try {
      await activeRedis.ping();
      return { usingRedis: true, status: "ready" };
    } catch {
      return { usingRedis: true, status: "unavailable" };
    }
  }
  return { usingRedis: false, status: "unavailable" };
}
