import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce, isSignedMessageExpired, logSecurityEvent, parseSignedMessage } from '@/lib/security';

const ETH_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

// ── Input validation helpers ──────────────────────────────────────────────
function sanitizeString(input: string, maxLength: number): string {
  return input.replace(/[\x00-\x1F\x7F]/g, '').trim().substring(0, maxLength);
}

function isValidDecimal(value: unknown, min: number, max: number): boolean {
  const num = typeof value === 'number' ? value : parseFloat(String(value));
  return !isNaN(num) && isFinite(num) && num >= min && num <= max;
}

// ── Sort options ──────────────────────────────────────────────────────────
const VALID_SORT_OPTIONS = ['price_asc', 'price_desc', 'newest'] as const;
type SortOption = (typeof VALID_SORT_OPTIONS)[number];

function parseSortOption(raw: string | null): SortOption {
  if (raw && VALID_SORT_OPTIONS.includes(raw as SortOption)) return raw as SortOption;
  return 'newest';
}

function safeDecimal(value: unknown, fallback: number): number {
  const num = typeof value === 'number' ? value : parseFloat(String(value));
  return Number.isFinite(num) ? num : fallback;
}

// ── Category allowlist ────────────────────────────────────────────────────
const ALLOWED_CATEGORIES = new Set([
  'General', 'Electronics', 'Services', 'Digital', 'Physical Goods',
]);

// ── GET: list/search/filter deals ─────────────────────────────────────────
async function handleGET(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  await checkRateLimit(clientIp, 'default');

  try {
    const { searchParams } = new URL(req.url);

    // ── 1. Pagination ──────────────────────────────────────────────────
    const page = Math.max(1, Math.floor(safeDecimal(searchParams.get('page'), 1)));
    const limit = Math.min(100, Math.max(1, Math.floor(safeDecimal(searchParams.get('limit'), 12))));
    const offset = (page - 1) * limit;

    // ── 2. Filters ─────────────────────────────────────────────────────
    const category = searchParams.get('category')?.trim() || null;
    const minPrice = safeDecimal(searchParams.get('minPrice'), 0);
    const maxPrice = safeDecimal(searchParams.get('maxPrice'), Infinity);
    const sortBy = parseSortOption(searchParams.get('sortBy'));

    // ── 3. Build base query ────────────────────────────────────────────
    let query = supabaseAdmin!
      .from('deals_list')
      .select('*', { count: 'exact' })
      .eq('status', 'Active');

    if (category) {
      query = query.eq('category', category);
    }
    if (minPrice > 0) {
      query = query.gte('price_naira', minPrice);
    }
    if (maxPrice < Infinity) {
      query = query.lte('price_naira', maxPrice);
    }

    // ── 4. Sorting ─────────────────────────────────────────────────────
    const { sortBy: sortCol, order } = (() => {
      switch (sortBy) {
        case 'price_asc': return { sortBy: 'price_naira', order: 'asc' as const };
        case 'price_desc': return { sortBy: 'price_naira', order: 'desc' as const };
        case 'newest':
        default: return { sortBy: 'created_at', order: 'desc' as const };
      }
    })();

    query = query.order(sortCol, { ascending: order === 'asc' });

    // ── 5. Apply pagination ────────────────────────────────────────────
    const { data: deals, error, count } = await query.range(offset, offset + limit - 1);

    if (error) {
      console.error('deals_list fetch error:', error);
      await logSecurityEvent(supabaseAdmin, 'deals_list_fetch_error', { error: String(error.message) });
      return NextResponse.json({ error: 'Failed to fetch deals' }, { status: 500 });
    }

    // ── 6. Increment view_count for featured deals (batch) ─────────────
    if (deals && deals.some(d => d.is_featured)) {
      const featuredIds = deals.filter(d => d.is_featured).map(d => d.id);
      if (featuredIds.length > 0) {
        await supabaseAdmin!.rpc('increment_deals_list_view_count', { ids: featuredIds });
      }
    }

    const total = count ?? 0;

    return NextResponse.json({
      deals,
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  } catch (err: unknown) {
    console.error('deals_list GET error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

// ── POST: create a deal listing ──────────────────────────────────────────
async function handlePOST(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'deal-create');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded. Try again later.' }, { status: 429 });
  }

  try {
    const {
      title, description, category, price_celo, price_naira,
      vendor_wallet, vendor_id, signature, message,
    } = await req.json();

    // ── 0. REQUIRED FIELDS ─────────────────────────────────────────────
    if (!title || !category || !price_naira || !vendor_wallet || !vendor_id || !signature || !message) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    // ── 1. INPUT VALIDATION ────────────────────────────────────────────
    if (!ETH_ADDRESS_RE.test(vendor_wallet)) {
      return NextResponse.json({ error: 'Invalid vendor wallet address' }, { status: 400 });
    }

    const MAX_PRICE_NAIRA = 10_000_000_000;
    const MAX_PRICE_CELO = 1_000_000;

    if (!isValidDecimal(price_naira, 0.01, MAX_PRICE_NAIRA)) {
      return NextResponse.json({ error: 'Invalid price_naira: must be a positive number' }, { status: 400 });
    }
    if (!isValidDecimal(price_celo, 0.001, MAX_PRICE_CELO)) {
      return NextResponse.json({ error: 'Invalid price_celo: must be a positive number' }, { status: 400 });
    }

    if (!ALLOWED_CATEGORIES.has(category)) {
      return NextResponse.json({ error: `Invalid category: must be one of ${[...ALLOWED_CATEGORIES].join(', ')}` }, { status: 400 });
    }

    const sanitizedTitle = sanitizeString(title, 256);
    const sanitizedDescription = description ? sanitizeString(description, 4096) : null;

    if (!sanitizedTitle) {
      return NextResponse.json({ error: 'Title is required and cannot contain only whitespace' }, { status: 400 });
    }

    // ── 2. VERIFY CALLER OWNS THE WALLET via signature ─────────────────
    const parsed = parseSignedMessage(message);
    if (!parsed?.nonce || !parsed.timestamp || isSignedMessageExpired(parsed.timestamp)) {
      return NextResponse.json({ error: 'Signature expired' }, { status: 401 });
    }

    const nonce = parsed.nonce;

    const isValid = await verifySignature({ address: vendor_wallet, signature, message });
    if (!isValid) {
      await logSecurityEvent(supabaseAdmin, 'deal_list_create_signature_rejected', { vendorWallet: vendor_wallet, nonce }, { actorWallet: vendor_wallet, severity: 'warn' });
      return NextResponse.json({ error: 'Invalid signature: wallet ownership verification failed' }, { status: 401 });
    }

    const nonceResult = await consumeNonce(supabaseAdmin, nonce);
    if (!nonceResult.ok) {
      await logSecurityEvent(supabaseAdmin, 'deal_list_create_nonce_rejected', { vendorWallet: vendor_wallet, nonce, reason: nonceResult.error }, { actorWallet: vendor_wallet, severity: 'warn' });
      return NextResponse.json({ error: nonceResult.error || 'Nonce already used. Please try again.' }, { status: nonceResult.duplicate ? 400 : 500 });
    }

    // ── 3. Confirm vendor_id belongs to this wallet in the DB ──────────
    const { data: profile, error: profileError } = await supabaseAdmin!
      .from('profiles')
      .select('id')
      .eq('id', vendor_id)
      .eq('wallet_address', vendor_wallet.toLowerCase())
      .single();

    if (profileError || !profile) {
      return NextResponse.json({ error: 'Vendor identity mismatch' }, { status: 403 });
    }

    // ── 4. INSERT DEAL LISTING ─────────────────────────────────────────
    const { data, error } = await supabaseAdmin!
      .from('deals_list')
      .insert({
        title: sanitizedTitle,
        description: sanitizedDescription,
        category,
        price_celo: Number(price_celo),
        price_naira: Number(price_naira),
        vendor_wallet: vendor_wallet.toLowerCase(),
        vendor_id,
        status: 'Active',
      })
      .select('id, title')
      .single();

    if (error) {
      console.error('Deal listing insert error:', error);
      await logSecurityEvent(supabaseAdmin, 'deal_list_create_insert_failed', { vendorWallet: vendor_wallet, title: sanitizedTitle, error: String(error.message) }, { actorWallet: vendor_wallet, severity: 'error' });
      return NextResponse.json({ error: 'Failed to create listing' }, { status: 400 });
    }

    await logSecurityEvent(supabaseAdmin, 'deal_list_create_completed', { vendorWallet: vendor_wallet, title: sanitizedTitle }, { actorWallet: vendor_wallet, severity: 'info' });
    return NextResponse.json({ success: true, deal: data });
  } catch (err: unknown) {
    console.error('Deal listing create error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export { handleGET as GET, handlePOST as POST };
