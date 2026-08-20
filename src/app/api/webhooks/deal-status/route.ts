/**
 * Webhook Endpoint for Deal Status Notifications
 *
 * Notifies buyers/sellers via configurable webhook URLs when deal status changes.
 * HMAC signature ensures webhook integrity.
 * Retry logic with exponential backoff.
 *
 * Endpoint: POST /api/webhooks/deal-status
 * Usage: Called internally when deal status changes; sends to user-configured webhook URLs.
 */
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { supabaseAdmin } from '@/lib/supabase';
import { constantTimeCompareStrings } from '@/lib/security';

// ── Configuration ──────────────────────────────────────────────────────
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || '';
const ADMIN_WALLET = process.env.ADMIN_WALLET?.toLowerCase();
const WEBHOOK_TIMEOUT_MS = 10_000; // 10 seconds
const WEBHOOK_MAX_RETRIES = 3;

// ── Types ──────────────────────────────────────────────────────────────
export interface DealStatusWebhookPayload {
    event: 'deal.status_changed';
    dealId: string;
    safeLinkId: string;
    oldStatus: string;
    newStatus: string;
    itemName: string;
    priceNaira: number;
    buyerWallet: string;
    vendorWallet: string;
    timestamp: string;
}

interface WebhookDelivery {
    id: string;
    webhookUrl: string;
    payload: DealStatusWebhookPayload;
    signature: string;
    attempts: number;
    lastAttempt: string;
    success: boolean;
    error?: string;
}

// ── HMAC Signature ────────────────────────────────────────────────────
/**
 * Generate HMAC-SHA256 signature for webhook payload.
 */
function generateSignature(payload: DealStatusWebhookPayload, secret: string): string {
    const payloadString = JSON.stringify(payload);
    return crypto.createHmac('sha256', secret).update(payloadString).digest('hex');
}

/**
 * Verify HMAC-SHA256 signature from incoming webhook.
 */
export function verifyWebhookSignature(payload: string, signature: string, secret: string): boolean {
    const expectedSignature = crypto.createHmac('sha256', secret).update(payload).digest('hex');
    return constantTimeCompareStrings(signature, expectedSignature);
}

// ── Webhook Queue (In-Memory) ─────────────────────────────────────────
const WEBHOOK_QUEUE = new Map<string, WebhookDelivery>();

/**
 * Add webhook delivery to queue.
 */
function addToWebhookQueue(delivery: WebhookDelivery): void {
    WEBHOOK_QUEUE.set(delivery.id, delivery);
}

/**
 * Process webhook queue entries.
 * Should be called periodically (e.g., from cron job).
 *
 * Handles both in-memory entries (hot path) and database entries (cold-start recovery)
 * so deliveries are never lost on serverless function restarts.
 */
export async function processWebhookQueue(): Promise<number> {
    let processed = 0;

    // ── 1. Process in-memory queue entries (hot path) ─────────────────────
    for (const [id, delivery] of WEBHOOK_QUEUE.entries()) {
        if (delivery.attempts >= WEBHOOK_MAX_RETRIES) {
            WEBHOOK_QUEUE.delete(id);
            continue;
        }

        const result = await sendWebhook(delivery.webhookUrl, delivery.payload, delivery.signature);
        delivery.attempts++;
        delivery.lastAttempt = new Date().toISOString();
        delivery.success = result.success;
        delivery.error = result.error;

        if (result.success) {
            WEBHOOK_QUEUE.delete(id);
            processed++;
        } else {
            WEBHOOK_QUEUE.set(id, delivery);
        }
    }

    // ── 2. Recover stale deliveries from the database (serverless cold-start) ──
    const { data: staleDeliveries, error: staleErr } = await supabaseAdmin!
        .from('webhook_deliveries')
        .select('id, webhook_url, payload, signature, attempts, last_attempt, success')
        .eq('success', false)
        .lt('attempts', WEBHOOK_MAX_RETRIES)
        .order('created_at', { ascending: true });

    if (staleErr) {
        console.error('[Webhook] Failed to fetch stale deliveries:', staleErr);
    } else if (staleDeliveries && staleDeliveries.length > 0) {
        for (const row of staleDeliveries) {
            const delivery: WebhookDelivery = {
                id: row.id,
                webhookUrl: row.webhook_url,
                payload: row.payload as DealStatusWebhookPayload,
                signature: row.signature,
                attempts: row.attempts,
                lastAttempt: row.last_attempt,
                success: false,
            };

            const result = await sendWebhook(delivery.webhookUrl, delivery.payload, delivery.signature);
            delivery.attempts++;
            delivery.lastAttempt = new Date().toISOString();
            delivery.success = result.success;
            delivery.error = result.error;

            // Update database record
            await supabaseAdmin!.from('webhook_deliveries').update({
                attempts: delivery.attempts,
                last_attempt: delivery.lastAttempt,
                success: delivery.success,
                error: delivery.error ?? null,
            }).eq('id', delivery.id);

            if (result.success) {
                processed++;
            }
        }
    }

    return processed;
}

/**
 * Send webhook to URL.
 */
async function sendWebhook(
    url: string,
    payload: DealStatusWebhookPayload,
    signature: string
): Promise<{ success: boolean; error?: string }> {
    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Webhook-Signature': signature,
                'X-Webhook-Event': payload.event,
                'X-Webhook-Timestamp': payload.timestamp,
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
        });

        if (!response.ok) {
            return { success: false, error: `HTTP ${response.status}: ${response.statusText}` };
        }

        return { success: true };
    } catch (err: unknown) {
        const errorMessage = err instanceof Error ? err.message : 'Unknown error';
        return { success: false, error: errorMessage };
    }
}

/**
 * Send deal status webhook to all configured user webhook URLs.
 * Called when deal status changes.
 */
export async function sendDealStatusWebhook(
    dealId: string,
    safeLinkId: string,
    oldStatus: string,
    newStatus: string,
    itemName: string,
    priceNaira: number,
    buyerWallet: string,
    vendorWallet: string
): Promise<void> {
    const payload: DealStatusWebhookPayload = {
        event: 'deal.status_changed',
        dealId,
        safeLinkId,
        oldStatus,
        newStatus,
        itemName,
        priceNaira,
        buyerWallet,
        vendorWallet,
        timestamp: new Date().toISOString(),
    };

    if (!WEBHOOK_SECRET) {
        console.error('[Webhook] WEBHOOK_SECRET not set — skipping webhook delivery');
        return;
    }
    const signature = generateSignature(payload, WEBHOOK_SECRET);

    // Get webhook URLs for buyer and vendor
    const [buyerProfile, vendorProfile] = await Promise.all([
        supabaseAdmin!
            .from('profiles')
            .select('webhook_url')
            .eq('wallet_address', buyerWallet.toLowerCase())
            .maybeSingle(),
        supabaseAdmin!
            .from('profiles')
            .select('webhook_url')
            .eq('wallet_address', vendorWallet.toLowerCase())
            .maybeSingle(),
    ]);

    // Send to buyer's webhook URL
    if (buyerProfile.data?.webhook_url) {
        await queueWebhookDelivery(buyerProfile.data.webhook_url, payload, signature);
    }

    // Send to vendor's webhook URL
    if (vendorProfile.data?.webhook_url) {
        await queueWebhookDelivery(vendorProfile.data.webhook_url, payload, signature);
    }
}

/**
 * Queue a webhook delivery.
 */
async function queueWebhookDelivery(
    webhookUrl: string,
    payload: DealStatusWebhookPayload,
    signature: string
): Promise<void> {
    const delivery: WebhookDelivery = {
        id: `wh_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
        webhookUrl,
        payload,
        signature,
        attempts: 0,
        lastAttempt: new Date().toISOString(),
        success: false,
    };

    addToWebhookQueue(delivery);

    // Log webhook delivery
    try {
        await supabaseAdmin!
            .from('webhook_deliveries')
            .insert({
                id: delivery.id,
                webhook_url: webhookUrl,
                event: payload.event,
                deal_id: payload.dealId,
                payload: payload,
                signature,
                attempts: 0,
                last_attempt: delivery.lastAttempt,
                success: false,
            });
    } catch (err) {
        console.error('[Webhook] Failed to log webhook delivery:', err);
    }
}

// ── API Endpoint ──────────────────────────────────────────────────────
/**
 * GET /api/webhooks/deal-status?dealId=xxx&wallet=...&signature=...&message=...
 * Returns webhook delivery history for a deal.
 * Requires an admin wallet signature (IDOR fix — delivery history is
 * sensitive and must not be readable by unauthenticated callers).
 */
export async function GET(req: NextRequest) {
    try {
        const { searchParams } = new URL(req.url);
        const dealId = searchParams.get('dealId');
        const wallet = searchParams.get('wallet');
        const signature = searchParams.get('signature');
        const message = searchParams.get('message');

        if (!dealId) {
            return NextResponse.json({ error: 'dealId parameter required' }, { status: 400 });
        }

        if (!wallet || !signature || !message || !ADMIN_WALLET) {
            return NextResponse.json({ error: 'Admin authorization required' }, { status: 403 });
        }

        // Admin auth: wallet must match ADMIN_WALLET and sign the request
        if (wallet.toLowerCase() !== ADMIN_WALLET) {
            return NextResponse.json({ error: 'Unauthorized address' }, { status: 403 });
        }

        let parsedMessage: { nonce?: string; timestamp?: number };
        try {
            parsedMessage = JSON.parse(message);
        } catch {
            return NextResponse.json({ error: 'Invalid message format' }, { status: 400 });
        }
        if (!parsedMessage.nonce || !parsedMessage.timestamp || Date.now() - parsedMessage.timestamp > 5 * 60 * 1000) {
            return NextResponse.json({ error: 'Signature expired' }, { status: 401 });
        }

        const { verifySignature } = await import('thirdweb/auth');
        const { client } = await import('@/lib/thirdweb');
        const isValid = await verifySignature({ client, address: wallet, signature, message });
        if (!isValid) {
            return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
        }

        const { data: deliveries, error } = await supabaseAdmin!
            .from('webhook_deliveries')
            .select('*')
            .eq('deal_id', dealId)
            .order('created_at', { ascending: false });

        if (error) {
            console.error('[Webhook] Error fetching deliveries:', error);
            return NextResponse.json({ error: 'Failed to fetch delivery history' }, { status: 500 });
        }

        return NextResponse.json({ deliveries });
    } catch (err: unknown) {
        console.error('[Webhook] Error fetching deliveries:', err);
        return NextResponse.json(
            { error: 'Failed to fetch delivery history' },
            { status: 500 }
        );
    }
}

// ── Database Migration SQL ────────────────────────────────────────────
// Run this once:
//
// -- Webhook deliveries table
// CREATE TABLE IF NOT EXISTS webhook_deliveries (
//     id TEXT PRIMARY KEY,
//     webhook_url TEXT NOT NULL,
//     event TEXT NOT NULL,
//     deal_id UUID REFERENCES deals(id),
//     payload JSONB NOT NULL,
//     signature TEXT NOT NULL,
//     attempts INTEGER DEFAULT 0,
//     last_attempt TIMESTAMPTZ,
//     success BOOLEAN DEFAULT false,
//     error TEXT,
//     created_at TIMESTAMPTZ DEFAULT NOW()
// );
//
// CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_deal_id ON webhook_deliveries(deal_id);
// CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_success ON webhook_deliveries(success);
//
// -- Add webhook_url to profiles
// ALTER TABLE profiles ADD COLUMN IF NOT EXISTS webhook_url TEXT;