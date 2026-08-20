import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';

// Default categories — falls back if DB returns empty
const DEFAULT_CATEGORIES = [
  { name: 'General', count: 0 },
  { name: 'Electronics', count: 0 },
  { name: 'Services', count: 0 },
  { name: 'Digital', count: 0 },
  { name: 'Physical Goods', count: 0 },
];

export async function GET(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  await checkRateLimit(clientIp, 'default');

  try {
    // Aggregate count of active deals per category
    const { data, error } = await supabaseAdmin!
      .from('deals_list')
      .select('category')
      .eq('status', 'Active')
      .order('category');

    if (error) {
      console.error('deals_list categories fetch error:', error);
      return NextResponse.json({ error: 'Failed to fetch categories' }, { status: 500 });
    }

    // Count deals per category
    const categoryMap = new Map<string, number>();
    (data ?? []).forEach((row: { category: string }) => {
      const cat = row.category ?? 'General';
      categoryMap.set(cat, (categoryMap.get(cat) ?? 0) + 1);
    });

    // Build result — prefer DB data, but keep defaults populated
    const categories: { name: string; count: number }[] = [];

    // Add categories from the DB
    for (const [name, count] of categoryMap) {
      categories.push({ name, count });
    }

    // Fill in default categories that have no DB entries
    for (const def of DEFAULT_CATEGORIES) {
      if (!categoryMap.has(def.name)) {
        categories.push({ name: def.name, count: 0 });
      }
    }

    // Sort by name for consistent output
    categories.sort((a, b) => a.name.localeCompare(b.name));

    return NextResponse.json({ categories });
  } catch (err: unknown) {
    console.error('deals_list categories error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
