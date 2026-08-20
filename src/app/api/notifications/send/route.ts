/**
 * POST /api/notifications/send
 *
 * Admin endpoint to send push/email notifications to users.
 * Uses the NotificationService from '@/lib/notifications' for delivery.
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { NotificationService } from '@/lib/notifications';
import { client } from '@/lib/thirdweb';

const VALID_CHANNEL_TYPES = ['email', 'whatsapp', 'telegram', 'discord'];

/**
 * Verify admin caller via x-agent-auth header.
 */
async function verifyAdminCaller(req: NextRequest): Promise<{ authorized: boolean; wallet?: string; reason?: string }> {
  const authHeader = req.headers.get('x-agent-auth');
  if (!authHeader) {
    return { authorized: false, reason: 'Missing x-agent-auth header' };
  }

  let authData: { wallet?: string; signature?: string; message?: string };
  try {
    authData = JSON.parse(authHeader);
  } catch {
    return { authorized: false, reason: 'Invalid JSON in x-agent-auth header' };
  }

  const { wallet, signature, message } = authData;
  if (!wallet || !signature || !message) {
    return { authorized: false, reason: 'Missing wallet, signature, or message' };
  }

  // Message format: NOTIFY_SEND:${timestamp}
  const messageParts = message.split(':');
  if (messageParts[0] !== 'NOTIFY_SEND') {
    return { authorized: false, reason: 'Invalid message prefix' };
  }
  const timestamp = parseInt(messageParts[1], 10);
  if (isNaN(timestamp) || Date.now() - timestamp > 5 * 60 * 1000) {
    return { authorized: false, reason: 'Signature expired' };
  }

  const isValid = await verifySignature({ client, address: wallet.toLowerCase(), signature, message });
  if (!isValid) {
    return { authorized: false, reason: 'Invalid signature' };
  }

  // Double-check role in DB
  const { data: profile } = await supabaseAdmin!
    .from('profiles')
    .select('role')
    .eq('wallet_address', wallet.toLowerCase())
    .maybeSingle();

  if (!profile || profile.role !== 'admin') {
    return { authorized: false, reason: 'Wallet is not an admin' };
  }

  return { authorized: true, wallet };
}

export async function POST(req: NextRequest) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'notify-send');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
  }

  const { authorized, reason } = await verifyAdminCaller(req);
  if (!authorized) {
    return NextResponse.json({ error: `Unauthorized: ${reason || 'Admin authentication required'}` }, { status: 403 });
  }

  try {
    const { to, type, channel, data } = await req.json();

    // ── 1. INPUT VALIDATION ─────────────────────────────────────────────
    if (!to || !type) {
      return NextResponse.json({ error: 'Missing required fields: to, type' }, { status: 400 });
    }

    // Determine channel (default to email)
    const notificationChannel = (channel ?? 'email') as string;
    if (!VALID_CHANNEL_TYPES.includes(notificationChannel)) {
      return NextResponse.json({ error: `Invalid channel. Must be one of: ${VALID_CHANNEL_TYPES.join(', ')}` }, { status: 400 });
    }

    if (typeof data !== 'object' || data === null) {
      return NextResponse.json({ error: 'Data must be an object with template variables' }, { status: 400 });
    }

    // ── 2. SEND NOTIFICATION ────────────────────────────────────────────
    const result = await NotificationService.send({
      channel: notificationChannel as 'email' | 'whatsapp' | 'telegram' | 'discord',
      to,
      template: type,
      data: data as Record<string, unknown>,
    });

    if (!result.success) {
      console.error('[NotificationService] Send failed:', result.error);
      return NextResponse.json({ error: result.error || 'Failed to send notification' }, { status: 500 });
    }

    return NextResponse.json({ success: true, sent: true });
  } catch (err: unknown) {
    console.error('Notification send error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
