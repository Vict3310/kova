import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';

const VALID_CATEGORIES = ['item_quality', 'communication', 'delivery', 'overall'];
const MIN_RATING = 1;
const MAX_RATING = 5;

function isValidDecimal(value: unknown, min: number, max: number): boolean {
  const num = typeof value === 'number' ? value : parseFloat(String(value));
  return !isNaN(num) && isFinite(num) && num >= min && num <= max;
}

export async function POST(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'default');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
  }

  try {
    const {
      deal_id, rated_wallet, rating, category, comment,
      wallet, signature, message,
    } = await req.json();

    // ── 0. REQUIRED FIELDS ───────────────────────────────────────────────
    if (!deal_id || !rated_wallet || rating === undefined || !category || !wallet || !signature || !message) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    // ── 1. INPUT VALIDATION ──────────────────────────────────────────────
    if (!isValidDecimal(rating, MIN_RATING, MAX_RATING)) {
      return NextResponse.json({ error: `Rating must be between ${MIN_RATING} and ${MAX_RATING}` }, { status: 400 });
    }

    if (!VALID_CATEGORIES.includes(category)) {
      return NextResponse.json({ error: `Invalid category. Must be one of: ${VALID_CATEGORIES.join(', ')}` }, { status: 400 });
    }

    if (typeof deal_id !== 'string' || deal_id.length < 6) {
      return NextResponse.json({ error: 'Invalid deal_id' }, { status: 400 });
    }

    if (typeof rated_wallet !== 'string' || rated_wallet.trim().length < 10) {
      return NextResponse.json({ error: 'Invalid rated_wallet address' }, { status: 400 });
    }

    const sanitizedComment = comment ? String(comment).trim().substring(0, 1024) : null;

    // ── 2. VERIFY REVIEWER WALLET ────────────────────────────────────────
    const timestampMatch = message.match(/(\d{10,13})/);
    if (!timestampMatch) {
      return NextResponse.json({ error: 'Invalid message format' }, { status: 400 });
    }
    const timestamp = parseInt(timestampMatch[1], 10);
    if (Date.now() - timestamp > 5 * 60 * 1000) {
      return NextResponse.json({ error: 'Signature expired' }, { status: 401 });
    }

    const isValid = await verifySignature({ address: wallet.toLowerCase(), signature, message });
    if (!isValid) {
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
    }

    // ── 3. Get reviewer's profile ────────────────────────────────────────
    const { data: reviewerProfile, error: profileError } = await supabaseAdmin!
      .from('profiles')
      .select('id')
      .eq('wallet_address', wallet.toLowerCase())
      .single();

    if (profileError || !reviewerProfile) {
      return NextResponse.json({ error: 'Reviewer profile not found' }, { status: 404 });
    }

    // ── 4. VERIFY reviewer is the buyer of this deal ─────────────────────
    const { data: deal, error: dealError } = await supabaseAdmin!
      .from('deals')
      .select('buyer_wallet')
      .eq('id', deal_id)
      .single();

    if (dealError || !deal) {
      return NextResponse.json({ error: 'Deal not found' }, { status: 404 });
    }

    if (deal.buyer_wallet !== wallet.toLowerCase()) {
      return NextResponse.json({ error: 'Only the deal buyer can submit a review' }, { status: 403 });
    }

    // ── 5. INSERT REVIEW ─────────────────────────────────────────────────
    const { data: review, error: reviewError } = await supabaseAdmin!
      .from('deal_ratings')
      .insert({
        deal_id,
        reviewer_id: reviewerProfile.id,
        rated_wallet: rated_wallet.toLowerCase(),
        rating: Number(rating),
        category,
        comment: sanitizedComment,
        is_public: true,
      })
      .select('id, rating, comment')
      .single();

    if (reviewError) {
      // Duplicate review (unique index on deal_id + reviewer_id)
      if (reviewError.code === '23505') {
        return NextResponse.json({ error: 'You have already reviewed this deal' }, { status: 409 });
      }
      console.error('Review insert error:', reviewError);
      return NextResponse.json({ error: 'Failed to submit review' }, { status: 400 });
    }

    // ── 6. UPDATE rated profile's rating_avg and rating_count ────────────
    // Fetch the rated wallet's profile to update their aggregate rating
    const { data: ratedProfile, error: ratedError } = await supabaseAdmin!
      .from('profiles')
      .select('id, rating_avg, rating_count')
      .eq('wallet_address', rated_wallet.toLowerCase())
      .maybeSingle();

    if (!ratedError && ratedProfile) {
      const newCount = (ratedProfile.rating_count ?? 0) + 1;
      const avg = ratedProfile.rating_avg ?? 0;
      const newAvg = Number(((Number(avg) * (newCount - 1) + Number(rating)) / newCount).toFixed(2));

      await supabaseAdmin!
        .from('profiles')
        .update({
          rating_avg: newAvg,
          rating_count: newCount,
        })
        .eq('id', ratedProfile.id);
    }

    return NextResponse.json({ success: true, rating: review });
  } catch (err: unknown) {
    console.error('Review submit error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
