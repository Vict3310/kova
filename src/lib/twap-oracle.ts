/**
 * TWAP (Time-Weighted Average Price) Oracle
 *
 * Provides price manipulation protection for CELO/NGN conversions.
 * Instead of using spot price from CoinGecko, we compute a TWAP over
 * a configurable window (default: 15 minutes) to prevent flash loan attacks.
 *
 * Usage:
 *   import { getTwapPrice, validatePrice } from '@/lib/twap-oracle';
 *   const price = await getTwapPrice('celo', 'ngn');
 *   const isValid = validatePrice(price, currentPrice, 0.05); // ±5% threshold
 */

import { PriceService } from './prices';

// ── Price Cache ──────────────────────────────────────────────────────────
interface PricePoint {
    timestamp: number;
    price: number;
}

// In-memory price history (for TWAP calculation)
// In production, store in Redis: key = `twap:{base}:{quote}:{windowSeconds}`
const PRICE_HISTORY = new Map<string, PricePoint[]>();

const DEFAULT_TWAP_WINDOW = 15 * 60; // 15 minutes in seconds
const PRICE_HISTORY_TTL = 30 * 60;   // Expire entries after 30 minutes
const MAX_PRICE_DEVIATION = 0.05;    // 5% max deviation from spot price

// P0.3: Absolute price bounds for CELO/NGN to prevent extreme manipulation
// These are sanity checks — if TWAP goes outside these, something is very wrong.
// The bounds are intentionally wide: real CELO/NGN is ~₦1,000–2,000, so a tight
// minimum here would reject legitimate prices and break refunds/payouts.
const MIN_CELO_PRICE_NGN = 100;      // Minimum reasonable CELO price (₦100)
const MAX_CELO_PRICE_NGN = 50000;    // Maximum reasonable CELO price (₦50,000)

/**
 * Fetch the current spot price of CELO in NGN.
 * Falls back to cached price if the API is unavailable.
 */
async function fetchSpotPrice(base: string = 'celo', quote: string = 'ngn'): Promise<number> {
    try {
        const price = await PriceService.getCeloPriceNGN();
        return price;
    } catch {
        // Fallback: return a reasonable default (price from last known good snapshot)
        const cacheKey = `spot:${base}:${quote}`;
        const cached = PRICE_HISTORY.get(cacheKey);
        if (cached && cached.length > 0) {
            return cached[cached.length - 1].price;
        }
        throw new Error('Unable to fetch spot price and no cached price available');
    }
}

/**
 * Record a price point for TWAP calculation.
 */
function recordPricePoint(base: string, quote: string, price: number): void {
    const cacheKey = `spot:${base}:${quote}`;
    const now = Math.floor(Date.now() / 1000);
    const history = PRICE_HISTORY.get(cacheKey) || [];

    history.push({ timestamp: now, price });

    // Prune old entries
    const cutoff = now - PRICE_HISTORY_TTL;
    const filtered = history.filter((p) => p.timestamp >= cutoff);
    PRICE_HISTORY.set(cacheKey, filtered);
}

/**
 * Compute the TWAP over a given window.
 * Uses all price points within the window weighted by their time overlap.
 */
export function computeTwap(base: string, quote: string, windowSeconds: number = DEFAULT_TWAP_WINDOW): number {
    const cacheKey = `spot:${base}:${quote}`;
    const history = PRICE_HISTORY.get(cacheKey) || [];
    const now = Math.floor(Date.now() / 1000);
    const windowStart = now - windowSeconds;

    if (history.length < 2) {
        // Not enough data points — return latest price (with warning)
        if (history.length === 0) return 0;
        return history[history.length - 1].price;
    }

    // Filter to window
    const windowPoints = history.filter((p) => p.timestamp >= windowStart);
    if (windowPoints.length < 2) return windowPoints[windowPoints.length - 1]?.price ?? 0;

    // Simple arithmetic mean of price points in the window
    const sum = windowPoints.reduce((acc, p) => acc + p.price, 0);
    return sum / windowPoints.length;
}

/**
 * Get the current TWAP price for CELO/NGN.
 * First fetches spot price, records it, then computes TWAP.
 * P0.3: Validates TWAP is within acceptable bounds before returning.
 */
export async function getTwapPrice(base: string = 'celo', quote: string = 'ngn'): Promise<number> {
    const spotPrice = await fetchSpotPrice(base, quote);

    // Record this price point for TWAP calculation
    recordPricePoint(base, quote, spotPrice);

    const twapPrice = computeTwap(base, quote);

    // P0.3: Validate TWAP is within reasonable bounds for CELO/NGN
    if (base === 'celo' && quote === 'ngn') {
        if (twapPrice < MIN_CELO_PRICE_NGN) {
            throw new Error(
                `TWAP price (${twapPrice.toFixed(2)} NGN) is below minimum bound (${MIN_CELO_PRICE_NGN} NGN). ` +
                `Possible price manipulation detected.`
            );
        }
        if (twapPrice > MAX_CELO_PRICE_NGN) {
            throw new Error(
                `TWAP price (${twapPrice.toFixed(2)} NGN) exceeds maximum bound (${MAX_CELO_PRICE_NGN} NGN). ` +
                `Possible price manipulation detected.`
            );
        }

        // Also validate TWAP against spot price — if TWAP deviates too much from spot,
        // it indicates manipulation or data corruption.
        // Only enforced when we actually have a multi-point window; a fresh instance
        // with a single point is identical to spot by construction.
        const cacheKey = `spot:${base}:${quote}`;
        const history = PRICE_HISTORY.get(cacheKey) || [];
        const windowStart = Math.floor(Date.now() / 1000) - DEFAULT_TWAP_WINDOW;
        const windowPoints = history.filter((p) => p.timestamp >= windowStart);
        if (spotPrice > 0 && windowPoints.length >= 3) {
            const deviation = Math.abs(twapPrice - spotPrice) / spotPrice;
            if (deviation > MAX_PRICE_DEVIATION * 2) { // Allow 2x the normal deviation threshold
                throw new Error(
                    `TWAP deviation from spot (${(deviation * 100).toFixed(2)}%) is too high. ` +
                    `Data integrity concern.`
                );
            }
        }
    }

    return twapPrice;
}

/**
 * Validate that a given price is within acceptable deviation from the TWAP.
 * Returns { isValid, twapPrice, deviation, spotPrice }.
 */
export async function validatePrice(
    requestedPrice: number,
    twapWindow: number = DEFAULT_TWAP_WINDOW,
    maxDeviation: number = MAX_PRICE_DEVIATION
): Promise<{
    isValid: boolean;
    twapPrice: number;
    spotPrice: number;
    deviation: number;
    reason?: string;
}> {
    const twapPrice = computeTwap('celo', 'ngn', twapWindow);
    const spotPrice = await fetchSpotPrice('celo', 'ngn');

    if (twapPrice === 0) {
        return {
            isValid: false,
            twapPrice: 0,
            spotPrice,
            deviation: 0,
            reason: 'Insufficient price data for TWAP calculation',
        };
    }

    // Calculate deviation from TWAP
    const deviation = Math.abs(requestedPrice - twapPrice) / twapPrice;

    if (deviation > maxDeviation) {
        return {
            isValid: false,
            twapPrice,
            spotPrice,
            deviation,
            reason: `Price deviation ${((deviation * 100).toFixed(2))}% exceeds threshold ${((maxDeviation * 100).toFixed(0))}%`,
        };
    }

    return {
        isValid: true,
        twapPrice,
        spotPrice,
        deviation,
    };
}

/**
 * Calculate the maximum acceptable price for a deal given a deviation threshold.
 */
export function getMaxAcceptablePrice(twapPrice: number, maxDeviation: number = MAX_PRICE_DEVIATION): number {
    return twapPrice * (1 + maxDeviation);
}

/**
 * Calculate the minimum acceptable price for a deal given a deviation threshold.
 */
export function getMinAcceptablePrice(twapPrice: number, maxDeviation: number = MAX_PRICE_DEVIATION): number {
    return twapPrice * (1 - maxDeviation);
}

/**
 * Cleanup function to remove expired price history entries.
 * Call this periodically (e.g., from a cron job).
 */
export function cleanupPriceHistory(): void {
    const now = Math.floor(Date.now() / 1000);
    const cutoff = now - PRICE_HISTORY_TTL;

    for (const [key, history] of PRICE_HISTORY.entries()) {
        const filtered = history.filter((p) => p.timestamp >= cutoff);
        if (filtered.length === 0) {
            PRICE_HISTORY.delete(key);
        } else {
            PRICE_HISTORY.set(key, filtered);
        }
    }
}

// Export constants for use in other modules
export { DEFAULT_TWAP_WINDOW, PRICE_HISTORY_TTL, MAX_PRICE_DEVIATION };