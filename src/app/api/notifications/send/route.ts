/**
 * POST /api/notifications/send
 *
 * Admin endpoint to send push/email notifications to users.
 * Uses the NotificationService from '@/lib/notifications' for delivery.
 */

import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit } from '@/lib/rate-limit';
import { NotificationService } from '@/lib/notifications';
import { verifyAdminAuth } from '@/lib/admin-auth';
import { getClientIp } from '@/lib/request';

const VALID_CHANNEL_TYPES = ['email', 'whatsapp', 'telegram', 'discord'];

export async function POST(req: NextRequest) {
  const clientIp = getClientIp(req);
  const rateCheck = await checkRateLimit(clientIp, 'notify-send');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
  }

  // SECURITY: read raw body first so the signature can be bound to it
  const rawBody = await req.text();
  const { authorized, wallet: callerWallet } = await verifyAdminAuth(req, { prefix: 'NOTIFY_SEND', rawBody });
  if (!authorized || !callerWallet) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
  }

  try {
    const { to, type, channel, data } = JSON.parse(rawBody);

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
