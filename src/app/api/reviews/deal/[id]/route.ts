import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  if (!id || id.length !== 36) {
    return NextResponse.json({ error: 'Invalid deal_id' }, { status: 400 });
  }

  try {
    const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    await checkRateLimit(clientIp, 'default');

    // Fetch all reviews for the rated wallet from this deal
    const { data: reviews, error } = await supabaseAdmin!
      .from('deal_ratings')
      .select(`
        id,
        rating,
        category,
        comment,
        is_public,
        created_at,
        reviewer_id
      `)
      .eq('deal_id', id)
      .eq('is_public', true)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Reviews fetch error:', error);
      return NextResponse.json({ error: 'Failed to fetch reviews' }, { status: 500 });
    }

    // Enrich with reviewer names
    const enriched: Array<{
      id: string;
      rating: number;
      category: string;
      comment: string | null;
      reviewer_name: string | null;
      created_at: string;
    }> = [];

    if (reviews && reviews.length > 0) {
      // Batch-fetch reviewer profiles
      const reviewerIds = reviews.map(r => r.reviewer_id);
      const { data: reviewers } = await supabaseAdmin!
        .from('profiles')
        .select('id, full_name')
        .in('id', reviewerIds);

      const nameMap = new Map<string, string | null>();
      reviewers?.forEach(p => nameMap.set(p.id, p.full_name ?? null));

      for (const review of reviews) {
        enriched.push({
          id: review.id,
          rating: review.rating,
          category: review.category,
          comment: review.comment,
          reviewer_name: nameMap.get(review.reviewer_id) ?? null,
          created_at: review.created_at,
        });
      }
    }

    return NextResponse.json({ reviews: enriched });
  } catch (err: unknown) {
    console.error('Reviews GET error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
