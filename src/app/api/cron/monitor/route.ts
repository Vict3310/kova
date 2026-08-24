/**
 * Event Monitoring & Alerts Cron Job
 *
 * Scheduled endpoint (Vercel Cron / external scheduler) that:
 * - Listens for on-chain events (FundsReleased, DisputeRaised, DisputeResolved, etc.)
 * - Monitors for unusual patterns (multiple deals between same parties, rapid escalations)
 * - Sends alerts to admin WhatsApp/Telegram/Email when thresholds are breached
 * - Processes pending webhook deliveries (P1.5)
 *
 * Endpoint: GET /api/cron/monitor
 * Authorization: Bearer $CRON_SECRET
 * Schedule: Every 5 minutes via Vercel Cron
 */
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { NotificationService } from '@/lib/notifications';
import { processWebhookQueue } from '@/app/api/webhooks/deal-status/route';
import { constantTimeCompareStrings } from '@/lib/security';
import { readContract, getContract } from 'thirdweb';
import { client } from '@/lib/thirdweb';
import { SAFETRADE_CONTRACT_ADDRESS, SAFETRADE_ABI, DealStatus } from '@/lib/contracts';

// ── Configuration ──────────────────────────────────────────────────────
const CRON_SECRET = process.env.CRON_SECRET;
const HIGH_VALUE_THRESHOLD = 50000; // ₦50,000 — threshold for high-value alerts
const RAPID_DEAL_WINDOW_MS = 3600000; // 1 hour
const RAPID_DEAL_THRESHOLD = 3; // More than 3 deals in 1 hour triggers alert

interface ChainEvent {
    event: string;
    dealId: number;
    timestamp: number;
    details: Record<string, unknown>;
}

/**
 * Verify this is a legitimate cron request.
 * P0.4: Uses crypto.timingSafeEqual to prevent timing attacks.
 */
function verifyCronAuth(req: NextRequest): boolean {
    const authHeader = req.headers.get('authorization');
    const token = authHeader?.replace('Bearer ', '');

    if (!token || !CRON_SECRET) {
        return false;
    }

    return constantTimeCompareStrings(token, CRON_SECRET);
}

/**
 * Fetch recent on-chain events from the contract.
 * In production, use a dedicated indexer (The Graph, Custom Event Listener) instead of polling.
 */
async function fetchRecentEvents(sinceTimestamp: number): Promise<ChainEvent[]> {
    const events: ChainEvent[] = [];

    // In production, use a dedicated indexer (The Graph, Custom Event Listener) instead of polling.
    // For now, we'll check the transaction_logs table for recent on-chain activity
    try {
        // Note: Thirdweb's event subscription API would be used here in production
        // For now, we'll check the transaction_logs table for recent on-chain activity
        const { data: recentLogs } = await supabaseAdmin!
            .from('transaction_logs')
            .select('*')
            .gte('timestamp', new Date(sinceTimestamp * 1000).toISOString())
            .eq('metadata->>type', 'ON_CHAIN_EVENT')
            .order('timestamp', { ascending: false })
            .limit(100);

        if (recentLogs) {
            for (const log of recentLogs) {
                const metadata = log.metadata as Record<string, unknown>;
                events.push({
                    event: metadata.event as string,
                    dealId: Number(metadata.deal_id),
                    timestamp: new Date(log.timestamp).getTime(),
                    details: metadata,
                });
            }
        }
    } catch (err) {
        console.error('[CronMonitor] Failed to fetch on-chain events:', err);
    }

    return events;
}

/**
 * Check for unusual deal patterns (rapid deal creation between same parties).
 */
async function checkRapidDealPatterns(): Promise<{ alerts: string[]; flaggedParties: string[] }> {
    const alerts: string[] = [];
    const flaggedParties: string[] = [];

    try {
        // Find wallets that created more than RAPID_DEAL_THRESHOLD deals in the last hour
        const { data: rapidDeals, error } = await supabaseAdmin!
            .from('deals')
            .select('vendor_wallet, buyer_wallet, created_at, safe_link_id, status')
            .gte('created_at', new Date(Date.now() - RAPID_DEAL_WINDOW_MS).toISOString());

        if (error) {
            console.error('[CronMonitor] Failed to fetch deals for pattern check:', error);
            return { alerts, flaggedParties };
        }

        if (!rapidDeals) return { alerts, flaggedParties };

        // Group by wallet
        const walletCounts = new Map<string, { count: number; dealIds: string[] }>();
        for (const deal of rapidDeals) {
            const vendor = deal.vendor_wallet?.toLowerCase();
            const buyer = deal.buyer_wallet?.toLowerCase();

            if (vendor) {
                const existing = walletCounts.get(vendor) ?? { count: 0, dealIds: [] };
                walletCounts.set(vendor, {
                    count: existing.count + 1,
                    dealIds: [...existing.dealIds, deal.safe_link_id!],
                });
            }
            if (buyer) {
                const existing = walletCounts.get(buyer) ?? { count: 0, dealIds: [] };
                walletCounts.set(buyer, {
                    count: existing.count + 1,
                    dealIds: [...existing.dealIds, deal.safe_link_id!],
                });
            }
        }

        // Flag wallets exceeding the threshold
        for (const [wallet, data] of walletCounts.entries()) {
            if (data.count >= RAPID_DEAL_THRESHOLD) {
                flaggedParties.push(wallet);
                alerts.push(
                    `Rapid deal pattern detected: ${wallet} involved in ${data.count} deals in the last hour ` +
                    `(threshold: ${RAPID_DEAL_THRESHOLD}). Deal IDs: ${data.dealIds.slice(0, 5).join(', ')}`
                );
            }
        }
    } catch (err) {
        console.error('[CronMonitor] Error checking rapid deal patterns:', err);
    }

    return { alerts, flaggedParties };
}

/**
 * Check for high-value deals that haven't been funded within the timeout period.
 */
async function checkUnfundedHighValueDeals(): Promise<string[]> {
    const alerts: string[] = [];

    try {
        const { data: pendingDeals } = await supabaseAdmin!
            .from('deals')
            .select('safe_link_id, price_naira, vendor_wallet, vendor_id, created_at')
            .eq('status', 'Pending')
            .gte('price_naira', HIGH_VALUE_THRESHOLD)
            .lte('created_at', new Date(Date.now() - 30 * 60 * 1000).toISOString()); // Older than 30 min

        if (pendingDeals) {
            for (const deal of pendingDeals) {
                alerts.push(
                    `High-value unfunded deal: ${deal.safe_link_id} (₦${deal.price_naira}) ` +
                    `created ${Math.floor((Date.now() - new Date(deal.created_at).getTime()) / 60000)} minutes ago`
                );
            }
        }
    } catch (err) {
        console.error('[CronMonitor] Error checking unfunded deals:', err);
    }

    return alerts;
}

/**
 * Send alerts via logging (WhatsApp/Email would require configured services).
 */
/**
 * Chain ↔ DB reconciliation: compare the escrow contract's on-chain status
 * against the database for recently-updated deals with blockchain IDs.
 * Divergence means a missed/incorrect status write — the highest-severity
 * integrity alert this system can produce.
 */
async function reconcileChainVsDb(): Promise<string[]> {
    const alerts: string[] = [];
    try {
        const { data: deals, error } = await supabaseAdmin!
            .from('deals')
            .select('id, safe_link_id, status, blockchain_deal_id')
            .not('blockchain_deal_id', 'is', null)
            .gte('updated_at', new Date(Date.now() - 24 * 3600_000).toISOString())
            .order('updated_at', { ascending: false })
            .limit(25);

        if (error) {
            console.error('[CronMonitor] Reconciliation query failed:', error);
            return [`Reconciliation query failed: ${error.message}`];
        }
        if (!deals?.length) return alerts;

        const contract = getContract({
            client,
            address: SAFETRADE_CONTRACT_ADDRESS,
            chain: (await import('thirdweb/chains')).celo,
            abi: SAFETRADE_ABI,
        });
        const CHAIN_STATUS_NAMES: Record<number, string> = {
            [DealStatus.Created]: 'Created',
            [DealStatus.Funded]: 'Funded',
            [DealStatus.Released]: 'Released',
            [DealStatus.Disputed]: 'Disputed',
            [DealStatus.Resolved]: 'Resolved',
            [DealStatus.Refunded]: 'Refunded',
            [DealStatus.Vetoed]: 'Vetoed',
        };

        for (const deal of deals) {
            try {
                const onChain = await readContract({
                    contract,
                    method: "getDeal",
                    params: [BigInt(deal.blockchain_deal_id as number)],
                }) as { status: bigint | number };

                const chainStatus = Number(onChain.status);
                const chainName = CHAIN_STATUS_NAMES[chainStatus] ?? `Unknown(${chainStatus})`;
                if (deal.status !== chainName && !(chainName === 'Created' && deal.status === 'Pending')) {
                    alerts.push(
                        `⚠️ STATE DIVERGENCE deal ${deal.safe_link_id}: DB='${deal.status}' but CHAIN='${chainName}'. ` +
                        `Investigate immediately — funds state is inconsistent.`
                    );
                }
            } catch (readErr) {
                // Missing on-chain deal or RPC hiccup — flag but don't crash the cron
                console.error(`[CronMonitor] Chain read failed for deal ${deal.safe_link_id}:`, readErr);
            }
        }
    } catch (err) {
        console.error('[CronMonitor] Reconciliation error:', err);
        alerts.push(`Reconciliation job errored: ${err instanceof Error ? err.message : String(err)}`);
    }
    return alerts;
}

async function sendAlerts(alerts: string[]): Promise<void> {
    if (alerts.length === 0) return;

    const alertMessage = alerts.slice(0, 3).join('\n\n');

    // Always log locally so alerts survive notification-channel outages
    console.error('[CronMonitor] ALERTS:', alertMessage);

    // Deliver via the notification service when an admin email is configured
    const adminEmail = process.env.ADMIN_ALERT_EMAIL;
    if (adminEmail) {
        await NotificationService.send({
            channel: 'email',
            to: adminEmail,
            template: 'security.alert',
            data: { subject: 'SafeTrade Monitor Alerts', body: alertMessage },
            priority: 'high',
        }).then((result) => {
            if (!result.success) console.error('[CronMonitor] Alert email failed:', result.error);
        }).catch((err) => console.error('[CronMonitor] Alert email error:', err));
    }

    // Optional Telegram escalation for faster on-call response
    const telegramChatId = process.env.ADMIN_ALERT_TELEGRAM_CHAT_ID;
    if (telegramChatId) {
        NotificationService.send({
            channel: 'telegram',
            to: telegramChatId,
            template: 'security.alert',
            data: { subject: 'SafeTrade Monitor', body: alertMessage },
            priority: 'critical',
        }).then((result) => {
            if (!result.success) console.error('[CronMonitor] Telegram alert failed:', result.error);
        }).catch((err) => console.error('[CronMonitor] Telegram alert error:', err));
    }
}

/**
 * Main cron job handler.
 */
export async function POST(req: NextRequest) {
    // Verify cron authentication
    if (!verifyCronAuth(req)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const startTime = Date.now();
    const allAlerts: string[] = [];

    try {
        // ── 1. Fetch recent on-chain events ──────────────────────────────
        const sinceTimestamp = Math.floor((startTime - 5 * 60 * 1000) / 1000); // Last 5 minutes
        const events = await fetchRecentEvents(sinceTimestamp);
        allAlerts.push(`Checked ${events.length} on-chain events from last 5 minutes`);

        // ── 2. Check for rapid deal patterns ─────────────────────────────
        const { alerts: patternAlerts, flaggedParties } = await checkRapidDealPatterns();
        if (patternAlerts.length > 0) {
            allAlerts.push(...patternAlerts);
            console.warn('[CronMonitor] Flagged parties:', flaggedParties);
        }

        // ── 3. Check for unfunded high-value deals ───────────────────────
        const unfundedAlerts = await checkUnfundedHighValueDeals();
        if (unfundedAlerts.length > 0) {
            allAlerts.push(...unfundedAlerts);
        }

        // ── 3b. Chain ↔ DB state reconciliation ─────────────────────────
        const reconcileAlerts = await reconcileChainVsDb();
        if (reconcileAlerts.length > 0) {
            allAlerts.push(...reconcileAlerts);
            await supabaseAdmin!
                .from('transaction_logs')
                .insert({
                    metadata: {
                        type: 'SECURITY_EVENT',
                        event: 'chain_db_divergence',
                        severity: 'error',
                        divergences: reconcileAlerts,
                        detected_at: new Date().toISOString(),
                    },
                });
        }

        // ── 4. Process pending webhook deliveries (P1.5) ─────────────────
        try {
            const webhookProcessed = await processWebhookQueue();
            if (webhookProcessed > 0) {
                allAlerts.push(`Processed ${webhookProcessed} pending webhook deliveries`);
            }
        } catch (webhookErr) {
            console.error('[CronMonitor] Failed to process webhook queue:', webhookErr);
        }

        // ── 5. Send alerts if any ────────────────────────────────────────
        if (allAlerts.length > 3) { // First 3-4 are info, rest are alerts
            await sendAlerts(allAlerts.filter((a) => !a.startsWith('Checked') && !a.startsWith('Processed')));
        }

        // ── 5. Log cron execution ────────────────────────────────────────
        await supabaseAdmin!
            .from('transaction_logs')
            .insert({
                metadata: {
                    type: 'CRON_EXECUTION',
                    eventsChecked: events.length,
                    alertsGenerated: allAlerts.length - 2,
                    flaggedParties,
                    executionTimeMs: Date.now() - startTime,
                },
            });

        return NextResponse.json({
            success: true,
            eventsChecked: events.length,
            alertsGenerated: allAlerts.length - 2,
            flaggedParties,
            executionTimeMs: Date.now() - startTime,
        });
    } catch (err: unknown) {
        console.error('[CronMonitor] Cron execution failed:', err);
        return NextResponse.json(
            { error: err instanceof Error ? err.message : 'Internal server error' },
            { status: 500 }
        );
    }
}

// ── Vercel Cron Configuration ─────────────────────────────────────────
// Add this to your vercel.json:
// {
//   "crons": [
//     {
//       "path": "/api/cron/monitor",
//       "schedule": "*/5 * * * *"
//     }
//   ]
// }