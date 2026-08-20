import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { logSecurityEvent } from '@/lib/security';
import { sanitizeSearchPattern } from '@/lib/escrow';

export async function GET(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  await checkRateLimit(clientIp, 'default');

  try {
    const { searchParams } = new URL(req.url);
    const rawQuery = searchParams.get('q')?.trim() || '';

    if (!rawQuery) {
      return NextResponse.json({ results: [], total: 0, query: '' });
    }

    // Sanitize the query — strip PostgREST metacharacters, limit length
    const query = sanitizeSearchPattern(rawQuery, 128).replace(/^%|%$/g, '');

    if (query.length < 2) {
      return NextResponse.json({ results: [], total: 0, query });
    }

    // Build a raw SQL search using ILIKE for title, description, category.
    // We use a raw query because Supabase JS client doesn't support
    // full-text ILIKE across multiple columns with a single filter.
    const searchPattern = sanitizeSearchPattern(query);
    const limit = 20;

    // Raw SQL query using ilike for each searchable column
    const { data: results, error, count } = await supabaseAdmin!
      .from('deals_list')
      .select('*', { count: 'exact' })
      .eq('status', 'Active')
      .or(`title.ilike."${searchPattern}",description.ilike."${searchPattern}",category.ilike."${searchPattern}"`)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      console.error('deals_list search error:', error);
      await logSecurityEvent(supabaseAdmin, 'deals_search_error', { query, error: String(error.message) });
      return NextResponse.json({ error: 'Search failed' }, { status: 500 });
    }

    return NextResponse.json({ results, total: count ?? 0, query });
  } catch (err: unknown) {
    console.error('deals_list search error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
