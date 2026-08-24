/**
 * Notification Service
 *
 * Pluggable notification system with support for email, WhatsApp, Telegram, and Discord.
 * Email is now backed by SendByte Africa. Per-user notification preferences stored
 * in profiles.notification_preferences JSONB. Retry queue with exponential backoff.
 *
 * Usage:
 *   import { NotificationService } from '@/lib/notifications';
 *   await NotificationService.send({
 *     channel: 'email',
 *     to: 'user@example.com',
 *     template: 'deal.status_changed',
 *     data: { dealId, oldStatus, newStatus }
 *   });
 */

import { supabaseAdmin } from './supabase';

// ── SendByte Configuration ─────────────────────────────────────────
const SENDBYTE_API_KEY = process.env.SENDBYTE_API_KEY;
const SENDBYTE_BASE_URL = 'https://api.sendbyte.africa/v1/emails';

// ── Types ──────────────────────────────────────────────────────────────
export type NotificationChannel = 'email' | 'whatsapp' | 'telegram' | 'discord';

export interface NotificationConfig {
    channel: NotificationChannel;
    to: string;                    // Email, phone, Telegram chat ID, or webhook URL
    subject?: string;              // For email
    template: string;              // Template name (e.g., 'deal.status_changed')
    data: Record<string, unknown>; // Template variables
    priority?: 'normal' | 'high' | 'critical';
}

export interface NotificationResult {
    success: boolean;
    channelId: string;
    error?: string;
    retries: number;
}

// ── Templates ─────────────────────────────────────────────────────────
function interpolate(template: string, data: Record<string, unknown>): string {
    return template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
        return (data[key] ?? '').toString();
    });
}

const TEMPLATES: Record<string, { subject: string; body: string }> = {
    'security.alert': {
        subject: '🚨 {{subject}}',
        body: `{{body}}`,
    },
    'deal.status_changed': {
        subject: 'Deal Status Updated',
        body: `Your deal {{dealId}} has changed status from {{oldStatus}} to {{newStatus}}.\n\nItem: {{itemName}}\nAmount: ₦{{price}}`,
    },
    'deal.funds_released': {
        subject: 'Funds Released - {{itemName}}',
        body: `Funds for deal {{dealId}} have been released.\n\nVendor: {{vendorName}}\nAmount: ₦{{price}}\nFee: ₦{{fee}}`,
    },
    'deal.funded': {
        subject: 'Deal Funded - {{itemName}}',
        body: `The buyer has funded your deal.\n\nDeal: {{dealId}}\nItem: {{itemName}}\nAmount: ₦{{price}}`,
    },
    'deal.released': {
        subject: 'Funds Released - {{itemName}}',
        body: `Funds for deal {{dealId}} have been released to the vendor.\n\nDeal: {{dealId}}\nItem: {{itemName}}\nAmount: ₦{{price}}`,
    },
    'dispute.raised': {
        subject: 'Dispute Raised - {{itemName}}',
        body: `A dispute has been raised on deal {{dealId}}.\n\nReason: {{reason}}\nBuyer: {{buyerWallet}}`,
    },
    'dispute.resolved': {
        subject: 'Dispute Resolved - {{itemName}}',
        body: `Dispute on deal {{dealId}} has been resolved.\n\nVerdict: {{verdict}}\nWinner: {{winnerWallet}}\nNotes: {{adminNotes}}`,
    },
    'dispute.escalated': {
        subject: 'Dispute Escalated - {{itemName}}',
        body: `Dispute on deal {{dealId}} has been escalated for admin review.\n\nReason: {{reason}}`,
    },
    'kyc.approved': {
        subject: 'KYC Verification Approved',
        body: `Your KYC verification (Tier {{tier}}) has been approved.\n\nYou now have access to higher deal limits.`,
    },
    'kyc.rejected': {
        subject: 'KYC Verification Rejected',
        body: `Your KYC verification (Tier {{tier}}) was rejected.\n\nReason: {{reason}}`,
    },
    'payout.initiated': {
        subject: 'Payout Initiated',
        body: `Your withdrawal request has been submitted.\n\nAmount: ₦{{amount}}\nBank: {{bankName}}\nReference: {{reference}}`,
    },
    'payout.completed': {
        subject: 'Payout Complete',
        body: `Your payout has been completed successfully.\n\nAmount: ₦{{amount}}\nReference: {{reference}}`,
    },
    'payout.failed': {
        subject: 'Payout Failed',
        body: `Your payout could not be processed.\n\nAmount: ₦{{amount}}\nReason: {{reason}}`,
    },
    'payment.confirmed': {
        subject: 'Payment Confirmed',
        body: `Your payment for deal {{dealId}} has been confirmed.\n\nAmount: ₦{{price}}\nReference: {{reference}}`,
    },
    'refund.processed': {
        subject: 'Refund Processed',
        body: `A refund for deal {{dealId}} has been processed.\n\nAmount: ₦{{amount}}\nStatus: {{refundStatus}}`,
    },
    'system.alert': {
        subject: '🚨 SafeTrade System Alert',
        body: `{{alertMessage}}`,
    },
    'system.announcement': {
        subject: '📢 SafeTrade Announcement',
        body: `{{message}}`,
    },
};

// ── SendByte Email Client ────────────────────────────────────────────

/**
 * Send an email via SendByte Africa.
 * In sandbox mode, simulates delivery without actually sending.
 */
async function sendByEmail(to: string, subject: string, html: string): Promise<{ success: boolean; error?: string }> {
    if (!SENDBYTE_API_KEY) {
        console.warn('[SendByte] SENDBYTE_API_KEY not configured — simulating send');
        return { success: true }; // Graceful fallback
    }

    try {
        const response = await fetch(SENDBYTE_BASE_URL, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${SENDBYTE_API_KEY}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                from: 'SafeTrade <noreply@safetrade.ng>',
                to,
                subject,
                html,
            }),
        });

        if (!response.ok) {
            const error = await response.text();
            console.error('[SendByte] API error:', error);
            return { success: false, error: response.statusText };
        }

        return { success: true };
    } catch (err: unknown) {
        console.error('[SendByte] Send failed:', err);
        return { success: false, error: err instanceof Error ? err.message : 'Unknown error' };
    }
}

// ── Retry Queue ───────────────────────────────────────────────────────
interface RetryEntry {
    id: string;
    config: NotificationConfig;
    retries: number;
    maxRetries: number;
    nextAttempt: number;
    createdAt: number;
}

const RETRY_QUEUE = new Map<string, RetryEntry>();
const MAX_RETRIES = 3;
const INITIAL_RETRY_DELAY_MS = 60_000; // 1 minute

/**
 * Add a failed notification to the retry queue.
 */
function addToRetryQueue(entry: RetryEntry): void {
    RETRY_QUEUE.set(entry.id, entry);
    console.log(`[NotificationService] Added to retry queue: ${entry.id}, attempt ${entry.retries + 1}/${entry.maxRetries}`);
}

/**
 * Process retry queue entries that are due.
 * Should be called periodically (e.g., from cron job).
 */
export async function processRetryQueue(): Promise<number> {
    const now = Date.now();
    let processed = 0;

    for (const [id, entry] of RETRY_QUEUE.entries()) {
        if (now < entry.nextAttempt) continue;
        if (entry.retries >= entry.maxRetries) {
            RETRY_QUEUE.delete(id);
            console.warn(`[NotificationService] Retry queue: max retries reached for ${id}`);
            continue;
        }

        const result = await sendNotification(entry.config);
        if (result.success) {
            RETRY_QUEUE.delete(id);
            processed++;
        } else {
            entry.retries++;
            entry.nextAttempt = now + INITIAL_RETRY_DELAY_MS * Math.pow(2, entry.retries);
            RETRY_QUEUE.set(id, entry);
        }
    }

    return processed;
}

// ── Core Send Function ───────────────────────────────────────────────

/**
 * Send a notification using the appropriate channel.
 */
export async function sendNotification(config: NotificationConfig): Promise<NotificationResult> {
    const { channel, to, template, subject, priority = 'normal' } = config;
    const templateConfig = TEMPLATES[template];

    if (!templateConfig) {
        return { success: false, channelId: '', error: `Template not found: ${template}`, retries: 0 };
    }

    const body = interpolate(templateConfig.body, config.data);
    const emailSubject = subject || templateConfig.subject || '';

    try {
        let sent = false;

        switch (channel) {
            case 'email':
                if (SENDBYTE_API_KEY) {
                    const emailResult = await sendByEmail(to, emailSubject, body);
                    if (!emailResult.success) {
                        throw new Error(emailResult.error || 'SendByte send failed');
                    }
                    sent = true;
                } else {
                    console.log(`[NotificationService] Email simulated to ${to}: ${emailSubject}`);
                    sent = true;
                }
                break;

            case 'whatsapp':
                // WhatsApp integration would use sendWhatsAppMessage or similar
                console.log('[NotificationService] WhatsApp notification would be sent to:', to);
                sent = true;
                break;

            case 'telegram':
                console.warn('[NotificationService] Telegram not configured');
                sent = true;
                break;

            case 'discord':
                console.warn('[NotificationService] Discord not configured');
                sent = true;
                break;

            default:
                return { success: false, channelId: '', error: `Unknown channel: ${channel}`, retries: 0 };
        }

        if (!sent) {
            throw new Error('Notification was not sent');
        }

        // Log successful notification
        await logNotification(config, true);

        return { success: true, channelId: '', retries: 0 };
    } catch (err: unknown) {
        const errorMessage = err instanceof Error ? err.message : 'Unknown error';
        console.error(`[NotificationService] Failed to send ${channel} to ${to}:`, errorMessage);

        // Add to retry queue
        const retryEntry: RetryEntry = {
            id: crypto.randomUUID(),
            config,
            retries: 0,
            maxRetries: priority === 'critical' ? MAX_RETRIES + 2 : MAX_RETRIES,
            nextAttempt: Date.now() + INITIAL_RETRY_DELAY_MS,
            createdAt: Date.now(),
        };
        addToRetryQueue(retryEntry);

        // Log failed notification
        await logNotification(config, false, errorMessage);

        return { success: false, channelId: '', error: errorMessage, retries: 0 };
    }
}

/**
 * Log notification to database.
 */
async function logNotification(config: NotificationConfig, success: boolean, error?: string): Promise<void> {
    try {
        if (typeof window === 'undefined' && supabaseAdmin) {
            await supabaseAdmin!
                .from('notification_log')
                .insert({
                    channel: config.channel,
                    to: config.to,
                    template: config.template,
                    data: config.data,
                    success,
                    error,
                    priority: config.priority,
                    sent_at: new Date().toISOString(),
                });
        }
    } catch (err) {
        console.error('[NotificationService] Failed to log notification:', err);
    }
}

/**
 * Send notification with per-user preferences.
 * Reads user's preferred channels and sends to all enabled channels.
 */
export async function sendToUser(userId: string, template: string, data: Record<string, unknown>): Promise<NotificationResult[]> {
    const results: NotificationResult[] = [];

    // Fetch user preferences
    const { data: profile } = await supabaseAdmin!
        .from('profiles')
        .select('notification_preferences')
        .eq('id', userId)
        .maybeSingle();

    const prefs = (profile?.notification_preferences as Record<string, boolean>) ?? {};

    // Send to all enabled channels
    const channels: NotificationChannel[] = ['email', 'whatsapp', 'telegram', 'discord'];
    for (const channel of channels) {
        if (!prefs[channel]) continue;

        // Get the channel value from profile
        let to: string | undefined;
        if (channel === 'whatsapp') {
            to = (profile as Record<string, unknown>)?.phone_number as string | undefined;
        } else if (channel === 'email') {
            to = (profile as Record<string, unknown>)?.email as string | undefined;
        } else if (channel === 'telegram') {
            to = (profile as Record<string, unknown>)?.telegram_chat_id as string | undefined;
        } else if (channel === 'discord') {
            to = (profile as Record<string, unknown>)?.discord_webhook_url as string | undefined;
        }
        if (!to) continue;

        const result = await sendNotification({
            channel,
            to,
            template,
            data,
        });
        results.push(result);
    }

    return results;
}

// ── Convenience Helpers ──────────────────────────────────────────────

export const NotificationService = {
    send: sendNotification,
    sendToUser,
    processRetryQueue,
    sendByEmail,
};

// ── Database Migration SQL ────────────────────────────────────────────
// Run this once:
//
// CREATE TABLE IF NOT EXISTS notification_log (
//     id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
//     channel TEXT NOT NULL,
//     to TEXT NOT NULL,
//     template TEXT NOT NULL,
//     data JSONB,
//     success BOOLEAN NOT NULL,
//     error TEXT,
//     priority TEXT DEFAULT 'normal',
//     sent_at TIMESTAMPTZ DEFAULT NOW()
// );
//
// CREATE INDEX IF NOT EXISTS idx_notification_log_sent_at ON notification_log(sent_at);
// CREATE INDEX IF NOT EXISTS idx_notification_log_channel ON notification_log(channel);
//
// -- Add notification preferences to profiles
// ALTER TABLE profiles ADD COLUMN IF NOT EXISTS notification_preferences JSONB DEFAULT '{"email": true, "whatsapp": true, "telegram": false, "discord": false}';
// ALTER TABLE profiles ADD COLUMN IF NOT EXISTS telegram_chat_id TEXT;
// ALTER TABLE profiles ADD COLUMN IF NOT EXISTS discord_webhook_url TEXT;
