/**
 * Deal Reconciliation Cron Job
 *
 * Scheduled endpoint that ensures deal state consistency between
 * the database and on-chain contract state.
 *
 * Endpoint: POST /api/cron/reconcile
 * Schedule: Every 5 minutes via Vercel Cron
 */
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { client } from '@/lib/thirdweb';
import { celo } from 'thirdweb/chains';
import { readContract } from 'thirdweb';
import { getContract } from 'thirdweb';
import { SAFETRADE_ABI, DealStatus } from '@/lib/contracts';
import { constantTimeCompareStrings } from '@/lib/security';

const CRON_SECRET = process.env.CRON_SECRET;
const CONTRACT_ADDRESS = process.env.SAFETRADE_CONTRACT_ADDRESS;

function verifyCronAuth(req: NextRequest): boolean {
    const authHeader = req.headers.get('authorization');
    const token = authHeader?.replace('Bearer ', '');
    return !!token && constantTimeCompareStrings(token, CRON_SECRET);
}

export async function POST(req: NextRequest) {
    if (!verifyCronAuth(req)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    if (!CONTRACT_ADDRESS || CONTRACT_ADDRESS === 'REPLACE_WITH_CELO_MAINNET_CONTRACT_ADDRESS') {
        console.warn('[CronReconcile] SAFETRADE_CONTRACT_ADDRESS not configured — skipping');
        return NextResponse.json({ success: true, message: 'Contract address not set, skipped' });
    }

    try {
        // Fetch deals that are in intermediate states
        const { data: staleDeals, error } = await supabaseAdmin!
            .from('deals')
            .select('*')
            .in('status', ['Pending', 'Funded'])
            .gte('created_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()) // Last 24h
            .order('created_at', { ascending: true });

        if (error) {
            console.error('[CronReconcile] Failed to fetch stale deals:', error);
            return NextResponse.json({ success: false, error: error.message }, { status: 500 });
        }

        if (!staleDeals || staleDeals.length === 0) {
            return NextResponse.json({ success: true, message: 'No stale deals found' });
        }

        let reconciled = 0;
        for (const deal of staleDeals) {
            try {
                // Check if the on-chain deal exists and matches our state
                const contract = getContract({
                    client,
                    address: CONTRACT_ADDRESS,
                    chain: celo,
                    abi: SAFETRADE_ABI,
                });

                const blockchainDealId = (deal.blockchain_deal_id as number) || 0;
                if (blockchainDealId <= 0) continue;

                const dealState = await readContract({
                    contract,
                    method: 'getDeal',
                    params: [BigInt(blockchainDealId)],
                });

                // getDeal returns a tuple: [buyer, vendor, amount, itemHash, status, buyerConfirmed, vendorConfirmed, deadline, resolvedAt, resolvedWinner]
                const dealArray = dealState as unknown as ReadonlyArray<unknown>;
                const onChainStatus = Number(dealArray[4]);
                const statusMap: Record<number, string> = {
                    [DealStatus.Created]: 'Pending',
                    [DealStatus.Funded]: 'Funded',
                    [DealStatus.Released]: 'Released',
                    [DealStatus.Disputed]: 'Disputed',
                    [DealStatus.Resolved]: 'Resolved',
                    [DealStatus.Refunded]: 'Refunded',
                };
                const mappedStatus = statusMap[onChainStatus] ?? deal.status;

                if (mappedStatus !== deal.status) {
                    console.log(`[CronReconcile] Syncing deal ${deal.safe_link_id}: ${deal.status} -> ${mappedStatus}`);
                    await supabaseAdmin!
                        .from('deals')
                        .update({ status: mappedStatus })
                        .eq('safe_link_id', deal.safe_link_id);
                    reconciled++;
                }
            } catch (err) {
                console.error(`[CronReconcile] Failed to reconcile deal ${deal.safe_link_id}:`, err);
            }
        }

        return NextResponse.json({ success: true, reconciled, totalChecked: staleDeals.length });
    } catch (err: unknown) {
        console.error('[CronReconcile] Cron execution failed:', err);
        return NextResponse.json(
            { error: err instanceof Error ? err.message : 'Internal server error' },
            { status: 500 }
        );
    }
}
