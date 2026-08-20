/**
 * Upstash Redis Client
 *
 * Centralized Redis client for SafeTrade/KOVA platform.
 * Used by: rate limiter, TWAP cache, circuit breaker, job queue, webhook deduplication.
 *
 * Fallback: All consumers should implement graceful degradation if Redis is unavailable.
 */

import { Redis } from "@upstash/redis";

interface RedisConfig {
  url: string;
  token: string;
}

/**
 * Create a Redis instance from environment variables.
 * Returns null if credentials are missing (graceful degradation).
 */
export function createRedisClient(config?: RedisConfig): Redis | null {
  const url = config?.url || process.env.UPSTASH_REDIS_REST_URL;
  const token = config?.token || process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!url || !token) {
    if (process.env.NODE_ENV === 'production') {
      console.warn(
        '[Redis] UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN must be set. ' +
        'Redis features will be unavailable.'
      );
    }
    return null;
  }

  try {
    const redis = new Redis({
      url,
      token,
    });
    console.log('[Redis] Client initialized successfully');
    return redis;
  } catch (error) {
    console.error('[Redis] Failed to initialize client:', error);
    return null;
  }
}

/**
 * Singleton Redis client — initialized once at module load.
 * Consumers should use this for consistent connection management.
 */
let _redis: Redis | null = null;

export function getRedis(): Redis | null {
  if (!_redis) {
    _redis = createRedisClient();
  }
  return _redis;
}

/**
 * Health check for Redis connection.
 * Returns true if Redis is reachable and responding.
 */
export async function checkRedisHealth(): Promise<boolean> {
  const redis = getRedis();
  if (!redis) return false;

  try {
    const pong = await redis.ping();
    return pong === 'PONG';
  } catch {
    return false;
  }
}

/**
 * Safely execute a Redis command with fallback.
 * Logs errors but doesn't throw — Redis should never crash the app.
 *
 * Usage:
 *   const value = await safeRedisGet<string>('user:123', async () => {
 *     const { data } = await supabaseAdmin.from('users').select('name').eq('id', 123).maybeSingle();
 *     return data?.name ?? null;
 *   });
 */
export async function safeRedisGet<T>(
  key: string,
  fallbackFn: () => Promise<T | null>
): Promise<T | null> {
  const redis = getRedis();
  if (!redis) {
    // No Redis — skip cache entirely, use fallback
    return fallbackFn();
  }

  try {
    const cached = await redis.get<T>(key);
    if (cached !== null) {
      return cached;
    }
  } catch (error) {
    console.error(`[Redis] GET ${key} failed:`, error);
  }

  // Cache miss or error — fetch from fallback
  const value = await fallbackFn();
  if (value !== null) {
    // Write back to cache (fire-and-forget)
    safeRedisSet(key, value, 60); // Default 60s TTL
  }
  return value;
}

/**
 * Safely set a value in Redis with TTL.
 * Fire-and-forget — never throws.
 */
export async function safeRedisSet<T>(
  key: string,
  value: T,
  ttlSeconds: number = 60
): Promise<void> {
  const redis = getRedis();
  if (!redis) return;

  try {
    await redis.set(key, value, { ex: ttlSeconds });
  } catch (error) {
    console.error(`[Redis] SET ${key} failed:`, error);
  }
}

/**
 * Safely delete a key from Redis.
 * Fire-and-forget — never throws.
 */
export async function safeRedisDel(key: string): Promise<void> {
  const redis = getRedis();
  if (!redis) return;

  try {
    await redis.del(key);
  } catch (error) {
    console.error(`[Redis] DEL ${key} failed:`, error);
  }
}

/**
 * Atomically increment a counter in Redis.
 * Fire-and-forget — never throws.
 */
export async function safeRedisIncr(
  key: string,
  ttlSeconds: number = 60
): Promise<number | null> {
  const redis = getRedis();
  if (!redis) return null;

  try {
    const count = await redis.incr(key);
    if (count === 1) {
      // First increment — set TTL
      await redis.expire(key, ttlSeconds);
    }
    return count;
  } catch (error) {
    console.error(`[Redis] INCR ${key} failed:`, error);
    return null;
  }
}

/**
 * Acquire a distributed lock in Redis.
 * Returns a lock handle that must be released with releaseLock().
 *
 * Usage:
 *   const lock = await acquireLock('deal:123:resolve', 10000);
 *   if (!lock) throw new Error('Could not acquire lock');
 *   try {
 *     // Critical section
 *   } finally {
 *     await releaseLock(lock);
 *   }
 */
export async function acquireLock(
  resource: string,
  ttlMs: number = 10000
): Promise<{ key: string; value: string; locked: boolean } | null> {
  const redis = getRedis();
  if (!redis) return null;

  const lockKey = `lock:${resource}`;
  const lockValue = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  try {
    const acquired = await redis.set(lockKey, lockValue, { nx: true, ex: Math.ceil(ttlMs / 1000) });
    if (acquired) {
      return { key: lockKey, value: lockValue, locked: true };
    }
    return { key: lockKey, value: lockValue, locked: false };
  } catch (error) {
    console.error(`[Redis] Lock acquire failed for ${resource}:`, error);
    return null;
  }
}

/**
 * Release a distributed lock.
 * Only succeeds if the lock value matches (prevents releasing someone else's lock).
 */
export async function releaseLock(lock: { key: string; value: string }): Promise<boolean> {
  const redis = getRedis();
  if (!redis) return false;

  const script = `
    if redis.call("get", KEYS[1]) == ARGV[1] then
      return redis.call("del", KEYS[1])
    else
      return 0
    end
  `;

  try {
    const result = await redis.eval(script, [lock.key], [lock.value]);
    return result === 1;
  } catch (error) {
    console.error(`[Redis] Lock release failed for ${lock.key}:`, error);
    return false;
  }
}
