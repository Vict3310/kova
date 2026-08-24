import { getClientIp } from '@/lib/request';

/**
 * GET /api/admin/analytics
 *
 * Admin-only dashboard analytics endpoint.
 * Returns comprehensive platform metrics including deal volumes,
 * payout stats, dispute counts, and activity trends.
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { verifyAdminAuth } from '@/lib/admin-auth';

/**
 * Fetch daily stats for the last N days.
 */
async function getDailyStats(days: number): Promise<Array<{ date: string; deals: number; payouts: number; disputes: number }>> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();

  const [dealsResult, payoutsResult, disputesResult] = await Promise.all([
    supabaseAdmin!
      .from('deals')
      .select('created_at')
      .gte('created_at', since),
    supabaseAdmin!
      .from('payouts')
      .select('created_at')
      .gte('created_at', since),
    supabaseAdmin!
      .from('disputes')
      .select('created_at')
      .gte('created_at', since),
  ]);

  // Build a map keyed by date string
  const map = new Map<string, { deals: number; payouts: number; disputes: number }>();
  for (let i = 0; i < days; i++) {
    const d = new Date(Date.now() - i * 86_400_000);
    const key = d.toISOString().split('T')[0];
    map.set(key, { deals: 0, payouts: 0, disputes: 0 });
  }

  const countRows = (rows: Array<{ created_at: string }>, field: 'deals' | 'payouts' | 'disputes') => {
    for (const row of rows) {
      const key = row.created_at.split('T')[0];
      const entry = map.get(key);
      if (entry) entry[field]++;
    }
  };

  countRows(dealsResult.data ?? [], 'deals');
  countRows(payoutsResult.data ?? [], 'payouts');
  countRows(disputesResult.data ?? [], 'disputes');

  // Return in ascending date order
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, stats]) => ({
    date,
    ...stats,
  }));
}

export async function GET(req: NextRequest) {
  const clientIp = getClientIp(req);
  const rateCheck = await checkRateLimit(clientIp, 'verify-admin');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
  }

  const { authorized } = await verifyAdminAuth(req, { prefix: 'ADMIN_ANALYTICS' });
  if (!authorized) {
    // Uniform 403 — never reveals why auth failed
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  try {
    // ── Aggregate metrics in parallel ─────────────────────────────────
    const [
      totalDeals,
      activeDeals,
      totalVolume,
      totalPayouts,
      totalPayoutAmount,
      pendingPayouts,
      disputesOpen,
      disputesEscalated,
      activeUsers,
      revenue,
      dailyStats,
    ] = await Promise.all([
      // Total deals
      supabaseAdmin!.from('deals').select('id', { count: 'exact', head: true }),
      // Active deals (Pending, Funded, Disputed)
      supabaseAdmin!
        .from('deals')
        .select('id', { count: 'exact', head: true })
        .in('status', ['Pending', 'Funded', 'Disputed']),
      // Total volume (sum of price_naira)
      supabaseAdmin!.from('deals').select('price_naira', { count: 'exact', head: true }).then(async ({ data, error }) => {
        if (error) return { sum: 0 };
        const sum = (data ?? []).reduce((acc, row) => acc + Number(row.price_naira ?? 0), 0);
        return { sum };
      }),
      // Total payouts count
      supabaseAdmin!.from('payouts').select('id', { count: 'exact', head: true }),
      // Total payout amount (Completed only)
      supabaseAdmin!.from('payouts').select('amount_naira', { count: 'exact', head: true }).then(async ({ data, error }) => {
        if (error) return { sum: 0 };
        const sum = (data ?? []).reduce((acc, row) => acc + Number(row.amount_naira ?? 0), 0);
        return { sum };
      }),
      // Pending payouts count
      supabaseAdmin!.from('payouts').select('id', { count: 'exact', head: true }).eq('status', 'Pending'),
      // Open disputes
      supabaseAdmin!.from('disputes').select('id', { count: 'exact', head: true }).eq('status', 'Open'),
      // Escalated disputes
      supabaseAdmin!.from('disputes').select('id', { count: 'exact', head: true }).eq('status', 'Escalated'),
      // Active users (distinct wallet_address in profiles)
      supabaseAdmin!
        .from('profiles')
        .select('wallet_address', { count: 'exact', head: true })
        .not('wallet_address', 'is', null),
      // Revenue (sum of service_fee from deals)
      supabaseAdmin!.from('deals').select('service_fee', { count: 'exact', head: true }).then(async ({ data, error }) => {
        if (error) return { sum: 0 };
        const sum = (data ?? []).reduce((acc, row) => acc + Number(row.service_fee ?? 0), 0);
        return { sum };
      }),
      // Daily stats (last 30 days)
      getDailyStats(30),
    ]);

    return NextResponse.json({
      success: true,
      analytics: {
        total_deals: totalDeals.count ?? 0,
        active_deals: activeDeals.count ?? 0,
        total_deals_volume: Number(totalVolume.sum ?? 0),
        total_payouts: totalPayouts.count ?? 0,
        total_payout_amount: Number(totalPayoutAmount.sum ?? 0),
        pending_payouts: pendingPayouts.count ?? 0,
        disputes_open: disputesOpen.count ?? 0,
        disputes_escalated: disputesEscalated.count ?? 0,
        active_users: activeUsers.count ?? 0,
        revenue: Number(revenue.sum ?? 0),
        daily_stats: dailyStats,
      },
    });
  } catch (err: unknown) {
    console.error('Analytics error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
