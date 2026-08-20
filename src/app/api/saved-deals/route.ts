import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce } from '@/lib/security';
import { client } from '@/lib/thirdweb';

export const dynamic = 'force-dynamic';

async function verifyCaller(req: NextRequest): Promise<string | null> {
  const header = req.headers.get('x-agent-auth');
  if (!header) return null;
  let authData: { wallet?: string; signature?: string; message?: string };
  try { authData = JSON.parse(header); } catch { return null; }
  const { wallet, signature, message } = authData;
  if (!wallet || !signature || !message) return null;

  const parsed = JSON.parse(message) as { purpose?: string; nonce?: string; timestamp?: number };
  if (!parsed || parsed.purpose !== 'SAVED_DEALS' || !parsed.nonce || !parsed.timestamp) return null;
  if (Date.now() - parsed.timestamp > 5 * 60 * 1000) return null;

  const isValid = await verifySignature({ client, address: wallet, signature, message });
  if (!isValid) return null;

  const nonceResult = await consumeNonce(supabaseAdmin, parsed.nonce);
  if (!nonceResult.ok) return null;

  return wallet.toLowerCase();
}

export async function GET(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'saved-deals');
  if (!rateCheck.allowed) return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });

  const wallet = await verifyCaller(req);
  if (!wallet) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { data, error } = await supabaseAdmin!
    .from('saved_deals')
    .select('deal_id')
    .eq('buyer_wallet', wallet);

  if (error) return NextResponse.json({ error: 'Failed to load saved deals' }, { status: 500 });
  return NextResponse.json({ saved: data?.map((row) => row.deal_id) ?? [] });
}

export async function POST(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'saved-deals');
  if (!rateCheck.allowed) return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });

  const wallet = await verifyCaller(req);
  if (!wallet) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const dealId = body.deal_id;
  if (!dealId || typeof dealId !== 'string' || dealId.length > 64) {
    return NextResponse.json({ error: 'Invalid deal_id' }, { status: 400 });
  }

  const { data: existing } = await supabaseAdmin!
    .from('saved_deals')
    .select('id')
    .eq('buyer_wallet', wallet)
    .eq('deal_id', dealId)
    .maybeSingle();

  if (existing) {
    const { error: delError } = await supabaseAdmin!
      .from('saved_deals')
      .delete()
      .eq('id', existing.id);
    if (delError) return NextResponse.json({ error: 'Failed to update saved deals' }, { status: 500 });
    return NextResponse.json({ saved: false });
  }

  const { error: insError } = await supabaseAdmin!
    .from('saved_deals')
    .insert({ buyer_wallet: wallet, deal_id: dealId });

  if (insError) return NextResponse.json({ error: 'Failed to save deal' }, { status: 500 });
  return NextResponse.json({ saved: true });
}
