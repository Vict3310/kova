/**
 * TWAP Price Cache (Redis-backed)
 *
 * Caches TWAP oracle results to avoid expensive on-chain price feed calls.
 * Prevents rate limiting from Chainlink/Uniswap price oracles.
 *
 * TTL: 30 seconds for active pairs (CELO/NGN), 5 minutes for stable pairs.
 *
 * Usage:
 *   import { getTwapCache, setTwapCache, invalidateTwapCache } from '@/lib/twap-cache';
 *   const price = await getTwapCache('celo', 'ngn');
 *   if (!price) {
 *     // Fetch fresh from oracle, then cache
 *     const freshPrice = await fetchPriceFromOracle();
 *     await setTwapCache('celo', 'ngn', freshPrice);
 *   }
 */

import { getRedis, safeRedisSet, safeRedisDel } from './redis';

// Cache key format
const TWAP_KEY = (base: string, quote: string) => `twap:${base.toLowerCase()}/${quote.toLowerCase()}`;

// TTLs in seconds
const ACTIVE_PAIR_TTL = 30;      // CELO/NGN changes frequently
const STABLE_PAIR_TTL = 300;     // Stablecoin pairs rarely change

/**
 * Get cached TWAP price if available and not expired.
 * Returns null if cache miss or Redis unavailable.
 */
export async function getTwapCache(base: string, quote: string): Promise<number | null> {
  const redis = getRedis();
  if (!redis) return null;

  const key = TWAP_KEY(base, quote);

  try {
    const cached = await redis.get<{ price: number; timestamp: number }>(key);
    if (!cached) return null;

    // Check if cache is still valid
    const age = Date.now() - cached.timestamp;
    const ttl = isStablePair(base, quote) ? STABLE_PAIR_TTL : ACTIVE_PAIR_TTL;

    if (age > ttl * 1000) {
      return null; // Cache expired
    }

    return cached.price;
  } catch (error) {
    console.error(`[TWAPCache] GET ${key} failed:`, error);
    return null;
  }
}

/**
 * Set TWAP price in cache with TTL.
 */
export async function setTwapCache(base: string, quote: string, price: number): Promise<void> {
  const ttl = isStablePair(base, quote) ? STABLE_PAIR_TTL : ACTIVE_PAIR_TTL;
  await safeRedisSet(TWAP_KEY(base, quote), { price, timestamp: Date.now() }, ttl);
}

/**
 * Invalidate TWAP cache for a specific pair.
 * Use after on-chain price manipulation detected.
 */
export async function invalidateTwapCache(base: string, quote: string): Promise<void> {
  await safeRedisDel(TWAP_KEY(base, quote));
}

/**
 * Invalidate all TWAP cache entries.
 * Use during emergency (e.g., major market event).
 */
export async function invalidateAllTwapCache(): Promise<void> {
  const redis = getRedis();
  if (!redis) return;

  try {
    // Use scan to find all TWAP keys (more efficient than keys pattern)
    let cursor = 0;
    const pattern = 'twap:*';
    const batchSize = 100;

    do {
      const result = await redis.scan(cursor, { match: pattern, count: batchSize });
      cursor = Number(result[0]);
      const keys = result[1];

      if (keys.length > 0) {
        await redis.del(...keys);
      }
    } while (cursor !== 0);
  } catch (error) {
    console.error('[TWAPCache] Bulk invalidate failed:', error);
  }
}

/**
 * Check if a pair is a stablecoin pair (longer TTL).
 */
function isStablePair(base: string, quote: string): boolean {
  const stablecoins = ['usdt', 'usdc', 'dai', 'busd', 'ngn'];
  const b = base.toLowerCase();
  const q = quote.toLowerCase();
  return stablecoins.includes(b) && stablecoins.includes(q);
}
