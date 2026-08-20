export type FailSafeFeature = 'arbitrate' | 'webhook' | 'release' | 'admin';

export interface FailSafeStatus {
  enabled: boolean;
  reasons: string[];
}

function isTruthy(value?: string): boolean {
  if (!value) return false;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

// Only the keys that are actually required for a feature may trip its fail-safe.
// A missing unrelated key (e.g. OPENAI_API_KEY) must never disable payments.
const FEATURE_KEYS: Record<FailSafeFeature, string[]> = {
  arbitrate: ['OPENAI_API_KEY'],
  webhook: ['WEBHOOK_SECRET'],
  release: ['SUPABASE_SERVICE_ROLE_KEY'],
  admin: [],
};

export function getFailSafeStatus(): FailSafeStatus {
  const reasons: string[] = [];
  const forced = isTruthy(process.env.SAFETRADE_FAIL_SAFE_MODE);

  if (forced) {
    reasons.push('SAFETRADE_FAIL_SAFE_MODE is forced');
  }

  for (const [feature, keys] of Object.entries(FEATURE_KEYS)) {
    for (const key of keys) {
      if (!process.env[key]) {
        reasons.push(`${key} is not configured (required for ${feature})`);
      }
    }
  }

  return {
    enabled: forced || reasons.length > 0,
    reasons,
  };
}

export function isFailSafeEnabled(feature: FailSafeFeature): boolean {
  const status = getFailSafeStatus();
  if (!status.enabled) return false;

  // The global fail-safe flag disables everything; otherwise only trip the
  // features whose own dependencies are missing.
  if (isTruthy(process.env.SAFETRADE_FAIL_SAFE_MODE)) return true;

  return FEATURE_KEYS[feature].some((key) => !process.env[key]);
}

export function getFailSafeMessage(feature: FailSafeFeature): string {
  if (isTruthy(process.env.SAFETRADE_FAIL_SAFE_MODE)) {
    return 'Fail-safe mode is forced via SAFETRADE_FAIL_SAFE_MODE';
  }
  const missing = FEATURE_KEYS[feature].filter((key) => !process.env[key]);
  if (missing.length === 0) return '';
  return `Missing required configuration for ${feature}: ${missing.join(', ')}`;
}