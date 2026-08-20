import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

export async function GET() {
  const checks: Record<string, 'ok' | 'error'> = {};

  // 1. Supabase reachability
  try {
    const { error } = await supabaseAdmin!.from('profiles').select('id').limit(1);
    checks.database = error ? 'error' : 'ok';
  } catch {
    checks.database = 'error';
  }

  // 2. Required env vars present
  const requiredEnv = [
    'NEXT_PUBLIC_SUPABASE_URL',
    'SUPABASE_SERVICE_ROLE_KEY',
    'NEXT_PUBLIC_THIRDWEB_CLIENT_ID',
    'PAYSTACK_SECRET_KEY',
    'AGENT_WALLET_PRIVATE_KEY',
    'SAFETRADE_CONTRACT_ADDRESS',
  ];
  const missingEnv = requiredEnv.filter((k) => !process.env[k]);
  checks.env = missingEnv.length === 0 ? 'ok' : 'error';

  const allOk = Object.values(checks).every((v) => v === 'ok');

  return NextResponse.json(
    {
      status: allOk ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      service: 'kova-backend',
      checks,
      ...(missingEnv.length > 0 && { missing_env: missingEnv }),
    },
    { status: allOk ? 200 : 503 }
  );
}
