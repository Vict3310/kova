/**
 * AI Circuit Breaker (Redis-backed)
 *
 * Monitors AI arbitration health and automatically switches to "human-only" mode
 * when consecutive failures or anomalous outputs are detected.
 *
 * REDIS MODE: Uses Upstash Redis for distributed state across all Vercel instances.
 * FALLBACK: If Redis unavailable, uses database (ai_circuit_breaker_config).
 *
 * Features:
 * - Tracks consecutive AI failures (failed API calls, invalid outputs)
 * - Tracks consecutive low-confidence verdicts (potential model degradation)
 * - Auto-disables autonomous resolution when thresholds are breached
 * - Provides admin override to force-enable or force-disable
 *
 * Usage:
 *   import { circuitBreaker, shouldDisableAutonomous } from '@/lib/ai-circuit-breaker';
 *   circuitBreaker.recordSuccess(); // or recordFailure()
 *   if (shouldDisableAutonomous()) { /* route to human review *\/ }
 */

import { supabaseAdmin } from './supabase';
import { getRedis } from './redis';

// ── Configuration ──────────────────────────────────────────────────────
const FAILURE_THRESHOLD = 3;        // Consecutive failures before tripping
const LOW_CONFIDENCE_THRESHOLD = 5; // Consecutive low-confidence before alerting
const RESET_WINDOW_MS = 5 * 60 * 1000; // Reset counters after 5 min of no activity
const DEFAULT_AUTONOMY_THRESHOLD = 0.85; // Default AI autonomy confidence threshold
const CIRCUIT_BREAKER_KEY = 'circuit_breaker:ai';

// ── State ──────────────────────────────────────────────────────────────
let circuitState: 'CLOSED' | 'OPEN' | 'HALF_OPEN' = 'CLOSED';
let consecutiveFailures = 0;
let consecutiveLowConfidence = 0;
let lastActivity = Date.now();
let autonomyThreshold = DEFAULT_AUTONOMY_THRESHOLD;
let adminOverride = false;
let useRedis = false;

// ── Initialization ─────────────────────────────────────────────────────

/**
 * Initialize circuit breaker state from Redis or database.
 * Call this at application startup.
 */
export async function initCircuitBreaker(): Promise<void> {
    const redis = getRedis();
    if (redis) {
        useRedis = true;
        try {
            const state = await redis.get<RedisState>(CIRCUIT_BREAKER_KEY);
            if (state) {
                loadStateFromRedis(state);
                return;
            }
        } catch (error) {
            console.error('[CircuitBreaker] Redis init failed, falling back to DB:', error);
            useRedis = false;
        }
    }

    // Fallback to database
    try {
        const { data } = await supabaseAdmin!
            .from('ai_circuit_breaker_config')
            .select('*')
            .maybeSingle();

        if (data) {
            loadStateFromRecord(data);
            return;
        }

        // Create default record
        const { data: created } = await supabaseAdmin!
            .from('ai_circuit_breaker_config')
            .insert({
                consecutive_failures: 0,
                consecutive_low_confidence: 0,
                last_activity: new Date().toISOString(),
                autonomy_threshold: DEFAULT_AUTONOMY_THRESHOLD,
                admin_override: false,
            })
            .select()
            .maybeSingle();

        if (created) {
            loadStateFromRecord(created);
        }
    } catch (err) {
        console.error('[CircuitBreaker] Failed to initialize from database:', err);
    }
}

// ── State Loading ──────────────────────────────────────────────────────

interface RedisState {
    state: string;
    consecutive_failures: number;
    consecutive_low_confidence: number;
    last_activity: number;
    autonomy_threshold: number;
    admin_override: boolean;
}

interface CircuitStateRecord {
    state: string;
    consecutive_failures: number;
    consecutive_low_confidence: number;
    last_activity: string;
    autonomy_threshold: number;
    admin_override: boolean;
    disabled_at: string | null;
    disabled_reason: string | null;
}

function loadStateFromRedis(state: RedisState): void {
    circuitState = state.state as 'CLOSED' | 'OPEN' | 'HALF_OPEN';
    consecutiveFailures = state.consecutive_failures ?? 0;
    consecutiveLowConfidence = state.consecutive_low_confidence ?? 0;
    lastActivity = state.last_activity ?? Date.now();
    autonomyThreshold = state.autonomy_threshold ?? DEFAULT_AUTONOMY_THRESHOLD;
    adminOverride = state.admin_override ?? false;
}

function loadStateFromRecord(record: CircuitStateRecord): void {
    circuitState = record.state as 'CLOSED' | 'OPEN' | 'HALF_OPEN';
    consecutiveFailures = record.consecutive_failures ?? 0;
    consecutiveLowConfidence = record.consecutive_low_confidence ?? 0;
    lastActivity = new Date(record.last_activity).getTime();
    autonomyThreshold = record.autonomy_threshold ?? DEFAULT_AUTONOMY_THRESHOLD;
    adminOverride = record.admin_override ?? false;
}

// ── State Saving ───────────────────────────────────────────────────────

/**
 * Save state to Redis (with atomic update via Lua script for concurrency safety).
 */
async function saveStateToRedis(): Promise<void> {
    if (!useRedis) return;

    const redis = getRedis();
    if (!redis) return;

    try {
        // Use Lua script for atomic update (prevents race conditions)
        const luaScript = `
      local key = KEYS[1]
      local state = ARGV[1]
      local failures = ARGV[2]
      local low_conf = ARGV[3]
      local last_activity = ARGV[4]
      local autonomy_threshold = ARGV[5]
      local admin_override = ARGV[6]
      local disabled_at = ARGV[7]
      local disabled_reason = ARGV[8]

      redis.call('SET', key, cjson.encode({
        state = state,
        consecutive_failures = tonumber(failures),
        consecutive_low_confidence = tonumber(low_conf),
        last_activity = tonumber(last_activity),
        autonomy_threshold = tonumber(autonomy_threshold),
        admin_override = admin_override == 'true',
        disabled_at = disabled_at,
        disabled_reason = disabled_reason
      }), 'EX', 3600)

      return 'OK'
    `;

        await redis.eval(
            luaScript,
            [CIRCUIT_BREAKER_KEY],
            [
                circuitState,
                String(consecutiveFailures),
                String(consecutiveLowConfidence),
                String(lastActivity),
                String(autonomyThreshold),
                String(adminOverride),
                circuitState === 'OPEN' ? new Date().toISOString() : null,
                circuitState === 'OPEN' ? 'Circuit breaker tripped' : null,
            ]
        );
    } catch (error) {
        console.error('[CircuitBreaker] Redis save failed:', error);
        // Fallback to database
        await saveStateToDatabase();
    }
}

/**
 * Save state to database (fallback when Redis unavailable).
 */
async function saveStateToDatabase(): Promise<void> {
    try {
        await supabaseAdmin!
            .from('ai_circuit_breaker_config')
            .upsert({
                id: 1,
                state: circuitState,
                consecutive_failures: consecutiveFailures,
                consecutive_low_confidence: consecutiveLowConfidence,
                last_activity: new Date().toISOString(),
                autonomy_threshold: autonomyThreshold,
                admin_override: adminOverride,
                disabled_at: circuitState === 'OPEN' ? new Date().toISOString() : null,
                disabled_reason: circuitState === 'OPEN' ? 'Circuit breaker tripped' : null,
            });
    } catch (err) {
        console.error('[CircuitBreaker] Failed to save state to database:', err);
    }
}

// ── Core Functions ─────────────────────────────────────────────────────

/**
 * Check if autonomous resolution should be disabled.
 * Returns true if the circuit is OPEN (tripped).
 */
export function shouldDisableAutonomous(): boolean {
    // Admin override can force-enable even when circuit is open
    if (adminOverride) return false;

    // Check for stale state — reset after window timeout
    if (Date.now() - lastActivity > RESET_WINDOW_MS) {
        resetCounters();
    }

    return circuitState === 'OPEN';
}

/**
 * Record a successful AI arbitration.
 * Decrements failure counters.
 */
export function recordSuccess(confidence: number): void {
    lastActivity = Date.now();

    if (confidence >= autonomyThreshold) {
        // Normal operation
        consecutiveFailures = 0;
        consecutiveLowConfidence = 0;
        if (circuitState === 'OPEN') {
            circuitState = 'HALF_OPEN'; // Testing recovery
        }
    } else {
        // Low confidence but not a failure
        consecutiveLowConfidence++;
        if (consecutiveLowConfidence >= LOW_CONFIDENCE_THRESHOLD) {
            console.warn('[CircuitBreaker] Low confidence threshold breached:', consecutiveLowConfidence);
            // Don't trip yet, just alert
        }
    }

    if (circuitState === 'HALF_OPEN') {
        // One success in HALF_OPEN -> CLOSED (recovered)
        circuitState = 'CLOSED';
    }

    saveStateToRedis();
}

/**
 * Record an AI arbitration failure.
 * Trips the circuit if threshold is breached.
 */
export function recordFailure(): void {
    lastActivity = Date.now();
    consecutiveFailures++;
    consecutiveLowConfidence = 0; // Reset low-confidence counter

    if (consecutiveFailures >= FAILURE_THRESHOLD) {
        circuitState = 'OPEN';
        console.error(
            '[CircuitBreaker] CIRCUIT TRIPPED! Autonomous resolution disabled. ' +
            `Consecutive failures: ${consecutiveFailures}`
        );
    }

    saveStateToRedis();
}

/**
 * Record a low-confidence verdict (below autonomy threshold).
 */
export function recordLowConfidence(): void {
    lastActivity = Date.now();
    consecutiveLowConfidence++;
    consecutiveFailures = 0;

    if (consecutiveLowConfidence >= LOW_CONFIDENCE_THRESHOLD) {
        console.warn(
            '[CircuitBreaker] Low confidence streak breached! ' +
            `Consecutive low-confidence: ${consecutiveLowConfidence}`
        );
        // Don't trip, but log for monitoring
    }

    saveStateToRedis();
}

/**
 * Reset all counters (for testing or manual recovery).
 */
export function resetCounters(): void {
    consecutiveFailures = 0;
    consecutiveLowConfidence = 0;
    if (circuitState === 'HALF_OPEN') {
        circuitState = 'CLOSED';
    }
    lastActivity = Date.now();
    saveStateToRedis();
}

/**
 * Get current circuit breaker status.
 */
export function getCircuitBreakerStatus(): {
    state: string;
    consecutiveFailures: number;
    consecutiveLowConfidence: number;
    autonomyThreshold: number;
    adminOverride: boolean;
    lastActivity: string;
} {
    return {
        state: circuitState,
        consecutiveFailures,
        consecutiveLowConfidence,
        autonomyThreshold,
        adminOverride,
        lastActivity: new Date(lastActivity).toISOString(),
    };
}

/**
 * Set autonomy threshold (admin-only).
 */
export function setAutonomyThreshold(threshold: number): void {
    if (threshold < 0 || threshold > 1) {
        throw new Error('Autonomy threshold must be between 0 and 1');
    }
    autonomyThreshold = threshold;
    saveStateToRedis();
}

/**
 * Toggle admin override (admin-only).
 */
export function setAdminOverride(enabled: boolean): void {
    adminOverride = enabled;
    if (enabled && circuitState === 'OPEN') {
        circuitState = 'HALF_OPEN';
    }
    saveStateToRedis();
}

// ── Database Migration SQL ────────────────────────────────────────────
// Run this once to create the config table (fallback):
//
// CREATE TABLE IF NOT EXISTS ai_circuit_breaker_config (
//     id INTEGER PRIMARY KEY DEFAULT 1,
//     state TEXT DEFAULT 'CLOSED',
//     consecutive_failures INTEGER DEFAULT 0,
//     consecutive_low_confidence INTEGER DEFAULT 0,
//     last_activity TIMESTAMPTZ DEFAULT NOW(),
//     autonomy_threshold DECIMAL DEFAULT 0.85,
//     admin_override BOOLEAN DEFAULT false,
//     disabled_at TIMESTAMPTZ,
//     disabled_reason TEXT
// );
//
// ALTER TABLE ai_circuit_breaker_config ENABLE ROW LEVEL SECURITY;
// CREATE POLICY "Admins can manage circuit breaker" ON ai_circuit_breaker_config
//     FOR ALL USING (
//         EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
//     );
