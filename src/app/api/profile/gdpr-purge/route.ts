import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySignature } from 'thirdweb/auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce, isSignedMessageExpired, parseSignedMessage } from '@/lib/security';
import { client } from '@/lib/thirdweb';
import { getClientIp } from '@/lib/request';

/**
 * GDPR Data Retention & Purge Endpoint
 *
 * Automatically purges old encrypted bank details and personal data
 * according to retention policies.
 *
 * Endpoints:
 *   PUT /api/profile/gdpr-purge - Manual trigger (admin only)
 *   POST /api/profile/erase - User-initiated data erasure (GDPR right to erasure)
 */

/**
 * Admin-only: Manually trigger the bank details purge function.
 *
 * Retention periods (see DB triggers / migrations):
 * - Encrypted bank details purged after 90 days
 * - Transaction logs kept 7 years (tax compliance)
 * - Feedback kept 2 years
 * - 30-day grace period before permanent deletion
 * PUT /api/profile/gdpr-purge
 *
 * SECURITY: This is a state-changing operation, so it uses PUT (not GET).
 * Auth header `x-admin-auth` is JSON: { wallet, signature, message }
 * where message = "GDPR_PURGE:${timestamp}:${nonce}" — the nonce is
 * consumed on use to prevent replay.
 */
export async function PUT(req: NextRequest) {
    try {
        const clientIp = getClientIp(req);
        const rateCheck = await checkRateLimit(clientIp, 'default');
        if (!rateCheck.allowed) {
            return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
        }

        // Verify admin authentication
        const authHeader = req.headers.get('x-admin-auth');
        if (!authHeader) {
            return NextResponse.json({ error: 'Admin authentication required' }, { status: 401 });
        }

        const { wallet, signature, message } = JSON.parse(authHeader);
        if (!wallet || !signature || !message) {
            return NextResponse.json({ error: 'Missing auth data' }, { status: 400 });
        }

        // Message format: GDPR_PURGE:${timestamp}:${nonce}
        const messageParts = String(message).split(':');
        if (messageParts[0] !== 'GDPR_PURGE') {
            return NextResponse.json({ error: 'Invalid message format' }, { status: 400 });
        }
        const timestamp = parseInt(messageParts[1], 10);
        if (isNaN(timestamp) || Date.now() - timestamp > 5 * 60 * 1000) {
            return NextResponse.json({ error: 'Signature expired' }, { status: 401 });
        }
        const nonce = messageParts[2];
        if (!nonce) {
            return NextResponse.json({ error: 'Missing nonce' }, { status: 400 });
        }

        // Verify signature
        const isValid = await verifySignature({ address: wallet, signature, message });
        if (!isValid) {
            return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
        }

        // Nonce replay protection
        const nonceResult = await consumeNonce(supabaseAdmin, nonce);
        if (!nonceResult.ok) {
            return NextResponse.json({ error: nonceResult.error || 'Nonce already used. Please try again.' }, { status: nonceResult.duplicate ? 400 : 500 });
        }

        // Verify admin role
        const { data: profile } = await supabaseAdmin!
            .from('profiles')
            .select('role')
            .eq('wallet_address', wallet.toLowerCase())
            .maybeSingle();

        if (!profile || profile.role !== 'admin') {
            return NextResponse.json({ error: 'Admin role required' }, { status: 403 });
        }

        // Call the database purge function
        const { error } = await supabaseAdmin!.rpc('purge_old_encrypted_bank_details');

        if (error) {
            console.error('[GDPR Purge] Database purge function error:', error);
            return NextResponse.json(
                { error: 'Purge failed. Please try again later.' },
                { status: 500 }
            );
        }

        return NextResponse.json({
            success: true,
            message: 'Bank details purge completed successfully',
            timestamp: new Date().toISOString(),
        });
    } catch (err: unknown) {
        console.error('[GDPR Purge] Unexpected error:', err);
        return NextResponse.json(
            { error: err instanceof Error ? err.message : 'Internal server error' },
            { status: 500 }
        );
    }
}

/**
 * User-initiated data erasure (GDPR right to erasure).
 *
 * POST /api/profile/erase
 * Body: { wallet, signature, message }
 *
 * This performs a soft-delete: anonymizes personal data while preserving
 * transaction history for legal compliance.
 */
export async function POST(req: NextRequest) {
    try {
        const clientIp = getClientIp(req);
        const rateCheck = await checkRateLimit(clientIp, 'onboarding');
        if (!rateCheck.allowed) {
            return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
        }

        const { wallet, signature, message } = await req.json();

        if (!wallet || !signature || !message) {
            return NextResponse.json({ error: 'Missing authentication data' }, { status: 400 });
        }

        // Verify signature
        const parsedMessage = parseSignedMessage(message);
        if (!parsedMessage?.nonce || !parsedMessage.timestamp || isSignedMessageExpired(parsedMessage.timestamp)) {
            return NextResponse.json({ error: 'Signature expired' }, { status: 401 });
        }

        const isValid = await verifySignature({ client, address: wallet, signature, message });
        if (!isValid) {
            return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
        }

        // P0.2: NONCE REPLAY PROTECTION
        const nonceResult = await consumeNonce(supabaseAdmin, parsedMessage.nonce);
        if (!nonceResult.ok) {
            return NextResponse.json({ error: nonceResult.error || 'Nonce already used. Please try again.' }, { status: nonceResult.duplicate ? 400 : 500 });
        }

        // Get user profile
        const { data: profile, error: profileError } = await supabaseAdmin!
            .from('profiles')
            .select('id, wallet_address')
            .eq('wallet_address', wallet.toLowerCase())
            .maybeSingle();

        if (profileError || !profile) {
            return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
        }

        // Check grace period — only allow erasure if profile is less than 30 days old
        // OR if no deals have been created
        const { count: dealCount } = await supabaseAdmin!
            .from('deals')
            .select('id', { count: 'exact', head: true })
            .or(`vendor_id.eq.${profile.id},buyer_wallet.eq.${wallet.toLowerCase()}`);

        if ((dealCount ?? 0) > 0) {
            // User has active deals — cannot erase yet
            return NextResponse.json(
                { error: 'Cannot erase profile with active deals. Please resolve all deals first.' },
                { status: 409 }
            );
        }

        // Perform soft delete via database function
        const { error: eraseError } = await supabaseAdmin!.rpc('soft_delete_profile', {
            user_uuid: profile.id,
        });

        if (eraseError) {
            console.error('[GDPR Erase] Database erase function error:', eraseError);
            return NextResponse.json(
                { error: 'Profile erase failed. Please try again later.' },
                { status: 500 }
            );
        }

        return NextResponse.json({
            success: true,
            message: 'Profile data has been anonymized. Transaction history preserved for compliance.',
            timestamp: new Date().toISOString(),
        });
    } catch (err: unknown) {
        console.error('[GDPR Erase] Unexpected error:', err);
        return NextResponse.json(
            { error: err instanceof Error ? err.message : 'Internal server error' },
            { status: 500 }
        );
    }
}

/**
 * Database Migration SQL for GDPR tables and functions:
 *
 * -- AI Circuit Breaker Config Table
 * CREATE TABLE IF NOT EXISTS ai_circuit_breaker_config (
 *     id INTEGER PRIMARY KEY DEFAULT 1,
 *     state TEXT DEFAULT 'CLOSED',
 *     consecutive_failures INTEGER DEFAULT 0,
 *     consecutive_low_confidence INTEGER DEFAULT 0,
 *     last_activity TIMESTAMPTZ DEFAULT NOW(),
 *     autonomy_threshold DECIMAL DEFAULT 0.85,
 *     admin_override BOOLEAN DEFAULT false,
 *     disabled_at TIMESTAMPTZ,
 *     disabled_reason TEXT
 * );
 *
 * -- Add indexes for retention queries
 * CREATE INDEX IF NOT EXISTS idx_deals_updated_status ON deals(updated_at, status);
 * CREATE INDEX IF NOT EXISTS idx_profiles_deleted_at ON profiles(deleted_at) WHERE deleted_at IS NOT NULL;
 * CREATE INDEX IF NOT EXISTS idx_feedback_created_at ON feedback(created_at);
 * CREATE INDEX IF NOT EXISTS idx_logs_created_at ON transaction_logs(timestamp);
 */