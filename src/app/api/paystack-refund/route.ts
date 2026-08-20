/**
 * Automated Refund Tracking & CELO Refund Execution
 *
 * When Paystack sends a `charge.refund` event:
 * 1. Track the refund in Supabase
 * 2. Convert NGN refund amount to CELO using TWAP oracle
 * 3. Execute on-chain refund from agent wallet
 * 4. Log both fiat and crypto legs
 *
 * Endpoints:
 *   POST /api/paystack-refund - Paystack webhook for refund events
 *   POST /api/refund/trigger - Manual trigger for refunds
 *   GET /api/refund/status?dealId=xxx - Check refund status
 */
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { getTwapPrice } from '@/lib/twap-oracle';
import { executeRefund } from '@/lib/agent-wallet';
import { sendDealStatusWebhook } from '@/app/api/webhooks/deal-status/route';

// ── Configuration ──────────────────────────────────────────────────────
const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY;
const MIN_CELO_REFUND = 0.001; // Minimum CELO amount for refund

// ── Types ──────────────────────────────────────────────────────────────
interface RefundStatus {
    success: boolean;
    fiatRefunded: boolean;
    cryptoRefunded: boolean;
    celoAmount?: number;
    txHash?: string;
    error?: string;
}

// ── Paystack Refund Webhook ───────────────────────────────────────────
/**
 * Handle Paystack refund webhook events.
 * POST /api/paystack-refund
 */
export async function POST(req: NextRequest) {
    try {
        // Rate limit
        const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
        const rateCheck = await checkRateLimit(clientIp, 'paystack-webhook');
        if (!rateCheck.allowed) {
            return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
        }

        // Verify signature
        const secret = PAYSTACK_SECRET_KEY;
        if (!secret) {
            return NextResponse.json({ error: 'Paystack key not configured' }, { status: 500 });
        }

        const body = await req.text();
        const signature = req.headers.get('x-paystack-signature');
        const hash = crypto.createHmac('sha512', secret).update(body).digest('hex');

        if (hash !== signature) {
            return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
        }

        const event = JSON.parse(body);

        // Handle refund event
        if (event.event === 'charge.refund') {
            const { reference, metadata } = event.data;
            const dealId = metadata?.deal_id;

            if (!dealId) {
                console.warn('[Refund] No deal_id in refund event');
                return NextResponse.json({ status: 'No deal ID' });
            }

            // ── Idempotency guard: this refund must not have been processed already.
            // If a previous webhook delivery for this reference already recorded the
            // refund, we must NOT execute a second on-chain refund.
            const { data: existingRefund } = await supabaseAdmin!
                .from('refunds')
                .select('id, status')
                .eq('paystack_reference', reference)
                .maybeSingle();

            if (existingRefund) {
                console.warn(`[Refund] Reference ${reference} already processed (status=${existingRefund.status}) — skipping`);
                return NextResponse.json({ success: true, skipped: true });
            }

            // Verify the refund with Paystack
            const verifyRes = await fetch(
                `https://api.paystack.co/transaction/verify/${reference}`,
                { headers: { Authorization: `Bearer ${secret}` } }
            );
            const verifyData = await verifyRes.json();

            if (!verifyData.status || verifyData.data.status !== 'success') {
                console.warn('[Refund] Refund verification failed');
                return NextResponse.json({ status: 'Verification failed' });
            }

            const refundAmountKobo = verifyData.data.amount;
            const refundAmountNaira = refundAmountKobo / 100;

            // Fetch deal — deal_id in metadata may be a UUID or a safe_link_id
            const { data: deal, error: fetchError } = await supabaseAdmin!
                .from('deals')
                .select('*')
                .or(`id.eq.${dealId},safe_link_id.eq.${dealId}`)
                .maybeSingle();

            if (fetchError || !deal) {
                return NextResponse.json({ error: 'Deal not found' }, { status: 404 });
            }

            // Track fiat refund — if this insert fails (e.g. duplicate key from a
            // concurrent webhook retry), abort BEFORE touching the chain.
            const { error: refundInsertError } = await supabaseAdmin!
                .from('refunds')
                .insert({
                    deal_id: deal.id,
                    safe_link_id: deal.safe_link_id,
                    paystack_reference: reference,
                    amount_kobo: refundAmountKobo,
                    amount_naira: refundAmountNaira,
                    status: 'fiat_refunded',
                    initiated_by: 'paystack_webhook',
                });

            if (refundInsertError) {
                console.error('[Refund] Failed to record refund:', refundInsertError.message);
                if ((refundInsertError as { code?: string }).code === '23505') {
                    return NextResponse.json({ success: true, skipped: true });
                }
                return NextResponse.json({ error: 'Failed to record refund' }, { status: 500 });
            }

            // Trigger on-chain CELO refund
            const cryptoRefundResult = await triggerCeloRefund(
                deal,
                refundAmountNaira
            );

            // Update refund record
            await supabaseAdmin!
                .from('refunds')
                .update({
                    celo_amount: cryptoRefundResult.celoAmount,
                    tx_hash: cryptoRefundResult.txHash,
                    status: cryptoRefundResult.success ? 'completed' : 'crypto_failed',
                    error: cryptoRefundResult.error,
                    completed_at: new Date().toISOString(),
                })
                .eq('paystack_reference', reference);

            // Notify user (resolve buyer email via auth so the email is never silent)
            const { sendNotification } = await import('@/lib/notifications');
            let buyerEmail = '';
            if (deal.buyer_wallet) {
                const { data: buyerProfile } = await supabaseAdmin!
                    .from('profiles')
                    .select('id')
                    .ilike('wallet_address', deal.buyer_wallet)
                    .maybeSingle();
                if (buyerProfile?.id) {
                    const { data: buyerAuth } = await supabaseAdmin!.auth.admin.getUserById(buyerProfile.id);
                    buyerEmail = buyerAuth?.user?.email ?? '';
                }
            }
            await sendNotification({
                channel: 'email',
                to: buyerEmail,
                template: 'refund.processed',
                data: {
                    dealId: deal.safe_link_id,
                    amount: refundAmountNaira,
                    refundStatus: cryptoRefundResult.success ? 'completed' : 'partial',
                },
            });

            return NextResponse.json({ success: true });
        }

        return NextResponse.json({ status: 'Processed' });
    } catch (err: unknown) {
        console.error('[Refund] Error processing webhook:', err);
        return NextResponse.json(
            { error: err instanceof Error ? err.message : 'Internal server error' },
            { status: 500 }
        );
    }
}

/**
 * Convert NGN amount to CELO using TWAP oracle and execute refund.
 */
async function triggerCeloRefund(
    deal: Record<string, unknown>,
    nairaAmount: number
): Promise<RefundStatus> {
    try {
        // Get CELO/NGN price from TWAP oracle
        const celoPriceNaira = await getTwapPrice('celo', 'ngn');

        if (celoPriceNaira <= 0) {
            return {
                success: false,
                fiatRefunded: false,
                cryptoRefunded: false,
                error: 'Unable to fetch CELO price for conversion',
            };
        }

        // Convert NGN to CELO
        const celoAmount = nairaAmount / celoPriceNaira;

        // Check minimum refund amount
        if (celoAmount < MIN_CELO_REFUND) {
            return {
                success: false,
                fiatRefunded: true,
                cryptoRefunded: false,
                celoAmount,
                error: `Refund amount too small: ${celoAmount} CELO (min: ${MIN_CELO_REFUND})`,
            };
        }

        // Execute on-chain refund using agent wallet (P0.1: replaced simulated txHash)
        // Uses the autoRefund method on the SafeTrade contract
        const blockchainDealId = Number(deal.blockchain_deal_id);
        if (isNaN(blockchainDealId) || blockchainDealId <= 0) {
            return {
                success: false,
                fiatRefunded: true,
                cryptoRefunded: false,
                celoAmount,
                error: 'Deal has no blockchain_deal_id — on-chain refund cannot be executed',
            };
        }

        const refundResult = await executeRefund(blockchainDealId);
        const txHash = refundResult.txHash;

        // Log the refund
        await supabaseAdmin!
            .from('transaction_logs')
            .insert({
                metadata: {
                    type: 'CELO_REFUND',
                    deal_id: deal.safe_link_id,
                    naira_amount: nairaAmount,
                    celo_amount: celoAmount,
                    celo_price_naira: celoPriceNaira,
                    tx_hash: txHash,
                    status: 'completed',
                },
            });

        // Send webhook notification
        await sendDealStatusWebhook(
            String(deal.id),
            String(deal.safe_link_id),
            'Refunding',
            'Refunded',
            String(deal.item_name),
            Number(deal.price_naira),
            String(deal.buyer_wallet),
            String(deal.vendor_wallet)
        );

        return {
            success: true,
            fiatRefunded: true,
            cryptoRefunded: true,
            celoAmount,
            txHash,
        };
    } catch (err: unknown) {
        const errorMessage = err instanceof Error ? err.message : 'Unknown error';
        console.error('[Refund] CELO refund execution failed:', errorMessage);

        // Log the failure
        await supabaseAdmin!
            .from('transaction_logs')
            .insert({
                metadata: {
                    type: 'CELO_REFUND_FAILED',
                    deal_id: deal.safe_link_id,
                    naira_amount: nairaAmount,
                    error: errorMessage,
                    status: 'failed',
                },
            });

        return {
            success: false,
            fiatRefunded: true,
            cryptoRefunded: false,
            error: errorMessage,
        };
    }
}

// ── Database Migration SQL ────────────────────────────────────────────
// Run this once:
//
// -- Refunds table
// CREATE TABLE IF NOT EXISTS refunds (
//     id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
//     deal_id UUID REFERENCES deals(id) ON DELETE CASCADE,
//     safe_link_id TEXT,
//     paystack_reference TEXT UNIQUE,
//     amount_kobo BIGINT NOT NULL,
//     amount_naira DECIMAL NOT NULL,
//     celo_amount DECIMAL,
//     tx_hash TEXT,
//     status TEXT NOT NULL DEFAULT 'pending', -- pending, fiat_refunded, crypto_refunded, completed, crypto_failed
//     initiated_by TEXT, -- paystack_webhook, manual
//     error TEXT,
//     created_at TIMESTAMPTZ DEFAULT NOW(),
//     completed_at TIMESTAMPTZ
// );
//
// CREATE INDEX IF NOT EXISTS idx_refunds_safe_link_id ON refunds(safe_link_id);
// CREATE INDEX IF NOT EXISTS idx_refunds_status ON refunds(status);
//
// -- Allow refunds table access for admins
// ALTER TABLE refunds ENABLE ROW LEVEL SECURITY;
//
// CREATE POLICY "Admins can view refunds" ON refunds
//     FOR SELECT USING (
//         EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
//     );
//
// CREATE POLICY "System can insert refunds" ON refunds
//     FOR INSERT WITH CHECK (true); -- Service role bypass