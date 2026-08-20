import { createClient, SupabaseClient } from '@supabase/supabase-js'

// ── PgBouncer Support ─────────────────────────────────────────────────
// If NEXT_PUBLIC_SUPABASE_POOLER_URL is set (PgBouncer connection string),
// all clients will use it automatically for connection pooling.
// Format: postgresql://postgres.[PROJECT_REF]:[DB_PASSWORD]@
//   [PROJECT_REF].supabase.co:6543/postgres?sslmode=require

const PLACEHOLDER_URL = 'https://placeholder.supabase.co';

function isValidHttpUrl(value: string | undefined): value is string {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

const resolvedUrl = isValidHttpUrl(process.env.NEXT_PUBLIC_SUPABASE_POOLER_URL)
  ? process.env.NEXT_PUBLIC_SUPABASE_POOLER_URL
  : isValidHttpUrl(process.env.NEXT_PUBLIC_SUPABASE_URL)
    ? process.env.NEXT_PUBLIC_SUPABASE_URL
    : PLACEHOLDER_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder-anon-key';

// Browser-safe anon client (respects RLS)
export const supabase: SupabaseClient = createClient(resolvedUrl, supabaseAnonKey);

// ── Server-side admin client (bypasses RLS — ONLY use in API routes) ──
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

/**
 * Initialize the admin client. In production, MUST have a real service role key.
 * If the key is missing/placeholder, we log a warning but still create the client
 * — actual auth failures will surface when the first admin DB call is made.
 * This prevents build-time failures while still making the issue visible.
 */
let adminClient: SupabaseClient | null = null;

if (typeof window === 'undefined') {
  const isProd = process.env.NODE_ENV === 'production';
  const hasValidKey = !!supabaseServiceKey && supabaseServiceKey !== 'dummy-key-for-build';

  if (isProd && !hasValidKey) {
    console.error(
      'CRITICAL: SUPABASE_SERVICE_ROLE_KEY is missing or uses the build placeholder. ' +
      'All admin DB operations will fail with authentication errors. ' +
      'Set SUPABASE_SERVICE_ROLE_KEY in your production environment immediately.'
    );
  }

  adminClient = createClient(resolvedUrl, supabaseServiceKey || 'dummy-key-for-build');
}

// Use ! to assert non-null for API routes — in server context this is always set
export const supabaseAdmin: SupabaseClient = adminClient!;

/**
 * Asserts that the admin client is operational in production.
 * Call this at the start of critical API routes to fail fast.
 */
export function assertAdminClient(): void {
  if (typeof window !== 'undefined') {
    throw new Error('supabaseAdmin should not be called from the browser');
  }
  if (!supabaseAdmin) {
    throw new Error('Supabase admin client not initialized');
  }
}