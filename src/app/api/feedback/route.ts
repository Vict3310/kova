import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce, isSignedMessageExpired, logSecurityEvent, parseSignedMessage } from '@/lib/security';
import { client } from '@/lib/thirdweb';

const ETH_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const ALLOWED_CATEGORIES = new Set(['Bug', 'Feature', 'Support']);

export async function POST(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'feedback-submit');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded. Try again later.' }, { status: 429 });
  }

  try {
    const { category, message, wallet, signature, envelope } = await req.json();
    if (!category || !message || !wallet || !signature || !envelope) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    if (!ALLOWED_CATEGORIES.has(category)) {
      return NextResponse.json({ error: 'Invalid category' }, { status: 400 });
    }

    const sanitizedMessage = String(message).replace(/[\x00-\x1F\x7F]/g, '').trim().substring(0, 2000);
    if (!sanitizedMessage) {
      return NextResponse.json({ error: 'Message is required' }, { status: 400 });
    }

    if (!ETH_ADDRESS_RE.test(wallet)) {
      return NextResponse.json({ error: 'Invalid wallet address' }, { status: 400 });
    }

    const parsed = parseSignedMessage(envelope);
    if (!parsed?.nonce || !parsed.timestamp || isSignedMessageExpired(parsed.timestamp)) {
      return NextResponse.json({ error: 'Signature expired' }, { status: 401 });
    }
    const nonce = parsed.nonce;

    const isValid = await verifySignature({ client, address: wallet, signature, message: envelope });
    if (!isValid) {
      await logSecurityEvent(supabaseAdmin, 'feedback_signature_rejected', { wallet, nonce }, { actorWallet: wallet, severity: 'warn' });
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
    }

    const nonceResult = await consumeNonce(supabaseAdmin, nonce);
    if (!nonceResult.ok) {
      return NextResponse.json({ error: nonceResult.error || 'Nonce already used. Please try again.' }, { status: nonceResult.duplicate ? 400 : 500 });
    }

    const { data: profile } = await supabaseAdmin!
      .from('profiles')
      .select('id')
      .eq('wallet_address', wallet.toLowerCase())
      .maybeSingle();

    const { error } = await supabaseAdmin!.from('feedback').insert({
      user_id: profile?.id ?? null,
      category,
      message: sanitizedMessage,
    });

    if (error) {
      console.error('Feedback insert error:', error);
      await logSecurityEvent(supabaseAdmin, 'feedback_insert_failed', { wallet, error: String(error.message) }, { actorWallet: wallet, severity: 'error' });
      return NextResponse.json({ error: 'Failed to submit feedback' }, { status: 500 });
    }

    await logSecurityEvent(supabaseAdmin, 'feedback_submitted', { wallet, category }, { actorWallet: wallet, severity: 'info' });
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    console.error('Feedback submit error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}