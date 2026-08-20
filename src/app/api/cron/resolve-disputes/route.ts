/**
 * Dispute Resolution Cron Job
 *
 * Scheduled endpoint that checks for stale or overdue disputes
 * and escalates them for manual arbitration.
 *
 * Endpoint: POST /api/cron/resolve-disputes
 * Schedule: Every 10 minutes via Vercel Cron
 */
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { constantTimeCompareStrings } from '@/lib/security';

const CRON_SECRET = process.env.CRON_SECRET;

function verifyCronAuth(req: NextRequest): boolean {
    const authHeader = req.headers.get('authorization');
    const token = authHeader?.replace('Bearer ', '');
    return !!token && constantTimeCompareStrings(token, CRON_SECRET);
}

export async function POST(req: NextRequest) {
    if (!verifyCronAuth(req)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    try {
        // Find disputes older than 7 days that are still unresolved
        const { data: staleDisputes, error } = await supabaseAdmin!
            .from('deals')
            .select('*')
            .eq('status', 'Disputed')
            .lte('updated_at', new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString())
            .order('created_at', { ascending: true });

        if (error) {
            console.error('[CronResolveDisputes] Failed to fetch stale disputes:', error);
            return NextResponse.json({ success: false, error: error.message }, { status: 500 });
        }

        if (!staleDisputes || staleDisputes.length === 0) {
            return NextResponse.json({ success: true, message: 'No stale disputes found' });
        }

        let escalated = 0;
        for (const deal of staleDisputes) {
            try {
                const daysOpen = Math.floor((Date.now() - new Date(deal.created_at).getTime()) / (24 * 60 * 60 * 1000));
                console.log(`[CronResolveDisputes] Escalating dispute ${deal.safe_link_id} (open ${daysOpen} days)`);

                // Mark as escalated for manual review
                await supabaseAdmin!
                    .from('deals')
                    .update({
                        status: 'Disputed',
                        escalated_at: new Date().toISOString(),
                    })
                    .eq('id', deal.id);

                escalated++;
            } catch (err) {
                console.error(`[CronResolveDisputes] Failed to escalate deal ${deal.safe_link_id}:`, err);
            }
        }

        return NextResponse.json({ success: true, escalated, totalChecked: staleDisputes.length });
    } catch (err: unknown) {
        console.error('[CronResolveDisputes] Cron execution failed:', err);
        return NextResponse.json(
            { error: err instanceof Error ? err.message : 'Internal server error' },
            { status: 500 }
        );
    }
}
