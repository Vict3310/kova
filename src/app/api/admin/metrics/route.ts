import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce } from '@/lib/security';
import { client } from '@/lib/thirdweb';

async function verifyAdminCaller(req: NextRequest): Promise<boolean> {
  const authHeader = req.headers.get('x-agent-auth');
  if (!authHeader) return false;

  let authData: { wallet?: string; signature?: string; message?: string };
  try { authData = JSON.parse(authHeader); } catch { return false; }

  const { wallet, signature, message } = authData;
  if (!wallet || !signature || !message) return false;

  // Message format: KOVA_ADMIN_METRICS:${timestamp}:${nonce}
  const parts = message.split(':');
  if (parts[0] !== 'KOVA_ADMIN_METRICS') return false;
  const ts = parseInt(parts[1], 10);
  if (isNaN(ts) || Date.now() - ts > 5 * 60 * 1000) return false;
  const nonce = parts[2];
  if (!nonce) return false;

  const isValid = await verifySignature({ client, address: wallet, signature, message });
  if (!isValid) return false;

  const nonceResult = await consumeNonce(supabaseAdmin, nonce);
  if (!nonceResult.ok) return false;

  const { data } = await supabaseAdmin!
    .from('profiles')
    .select('role')
    .ilike('wallet_address', wallet)
    .maybeSingle();

  return data?.role === 'admin';
}

export async function GET(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'admin-metrics');
  if (!rateCheck.allowed) return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });

  const authorized = await verifyAdminCaller(req);
  if (!authorized) return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });

  try {
    const { data, error } = await supabaseAdmin!.rpc('get_platform_metrics');
    if (error) throw error;
    return NextResponse.json(data, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (err: unknown) {
    console.error('Metrics error:', err);
    return NextResponse.json({ error: 'Failed to fetch metrics' }, { status: 500 });
  }
}
