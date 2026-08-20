import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';

export async function GET(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'default');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded. Try again later.' }, { status: 429 });
  }

  const { searchParams } = new URL(req.url);
  const dealId = searchParams.get('dealId');
  if (!dealId) {
    return NextResponse.json({ error: 'dealId parameter required' }, { status: 400 });
  }

  try {
    const { data: refunds, error } = await supabaseAdmin!
      .from('refunds')
      .select('*')
      .eq('safe_link_id', dealId)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('[Refund] Error fetching refunds:', error);
      return NextResponse.json({ error: 'Failed to fetch refund status' }, { status: 500 });
    }

    return NextResponse.json({ refunds });
  } catch (err: unknown) {
    console.error('[Refund] Error fetching status:', err);
    return NextResponse.json({ error: 'Failed to fetch refund status' }, { status: 500 });
  }
}