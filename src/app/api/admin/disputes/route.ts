import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce } from '@/lib/security';
import { sanitizeSearchPattern } from '@/lib/escrow';
import { client } from '@/lib/thirdweb';

async function verifyAdminCaller(req: NextRequest): Promise<boolean> {
  const authHeader = req.headers.get('x-agent-auth');
  if (!authHeader) return false;

  let authData: { wallet?: string; signature?: string; message?: string };
  try { authData = JSON.parse(authHeader); } catch { return false; }

  const { wallet, signature, message } = authData;
  if (!wallet || !signature || !message) return false;

  // Message format: KOVA_ADMIN_DISPUTES:${timestamp}:${nonce}
  const parts = message.split(':');
  if (parts[0] !== 'KOVA_ADMIN_DISPUTES') return false;
  const ts = parseInt(parts[1], 10);
  if (isNaN(ts) || Date.now() - ts > 5 * 60 * 1000) return false;
  const nonce = parts.slice(2).join(':');
  if (!nonce) return false;

  const isValid = await verifySignature({ client, address: wallet, signature, message });
  if (!isValid) return false;

  const nonceResult = await consumeNonce(supabaseAdmin, nonce);
  if (!nonceResult.ok) return false;

  const { data: profile } = await supabaseAdmin!
    .from('profiles')
    .select('role')
    .eq('wallet_address', wallet.toLowerCase())
    .maybeSingle();

  return profile?.role === 'admin';
}

export async function GET(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'admin-metrics');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
  }

  const authorized = await verifyAdminCaller(req);
  if (!authorized) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  try {
    const { searchParams } = new URL(req.url);
    const query = searchParams.get('q')?.trim().substring(0, 100) || null;

    const [disputesResult, metricsResult] = await Promise.all([
      supabaseAdmin!
        .from('disputes')
        .select('id, status, evidence_notes, admin_notes, raised_by, created_at, deals(id, item_name, price_naira, safe_link_id, blockchain_deal_id, buyer_wallet, vendor_wallet, vendor_id, evidence_url, profiles:vendor_id(full_name))')
        .eq('status', 'Open')
        .order('created_at', { ascending: false }),
      supabaseAdmin!.rpc('get_deal_metrics'),
    ]);

    if (disputesResult.error) {
      console.error('[Admin] Fetch disputes error:', disputesResult.error);
      return NextResponse.json({ error: 'Failed to fetch disputes' }, { status: 500 });
    }

    const metricsError = metricsResult.error;
    const disputes = (disputesResult.data ?? []).map((row) => ({
      ...row,
      deals: row.deals ?? null,
    }));

    let dbQuery = supabaseAdmin!
      .from('deals')
      .select('*, disputes!inner(id, status)')
      .eq('status', 'Disputed')
      .eq('disputes.status', 'Open')
      .order('created_at', { ascending: false });

    if (query) {
      const pattern = sanitizeSearchPattern(query);
      dbQuery = dbQuery.or(
        `safe_link_id.ilike."${pattern}",vendor_wallet.ilike."${pattern}",buyer_wallet.ilike."${pattern}",item_name.ilike."${pattern}"`
      ).limit(10);
    }

    const { data: deals, error } = await dbQuery;
    if (error) {
      console.error('[Admin] Fetch disputed deals error:', error);
      return NextResponse.json({ error: 'Failed to fetch disputed deals' }, { status: 500 });
    }

    const normalized = (deals ?? []).map((deal) => ({
      ...deal,
      dispute_id: deal.disputes?.[0]?.id ?? null,
      disputes: undefined,
    }));

    return NextResponse.json({
      disputes,
      deals: normalized,
      metrics: metricsError ? null : metricsResult.data,
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err: unknown) {
    console.error('[Admin] Disputes error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}