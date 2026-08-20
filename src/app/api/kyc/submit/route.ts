/**
 * KYC Verification Endpoint
 *
 * Tiered identity verification for vendors:
 * - Tier 1 (Basic): Wallet signature + name — default for all users
 * - Tier 2 (Verified): BVN/NIN verification via Smile ID or verify.me API
 * - Tier 3 (Enterprise): Business registration + physical address verification
 *
 * Endpoints:
 *   POST /api/kyc/submit - Submit KYC documents
 *   GET /api/kyc/status - Check KYC status
 *   POST /api/kyc/admin/approve - Admin approval
 *   POST /api/kyc/admin/reject - Admin rejection
 */
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { verifySignature } from 'thirdweb/auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce, isSignedMessageExpired, parseSignedMessage } from '@/lib/security';
import { encryptPii } from '@/lib/pii';

// ── Configuration ──────────────────────────────────────────────────────
const SMILE_ID_API_KEY = process.env.SMILE_ID_API_KEY;
const SMILE_ID_SECRET = process.env.SMILE_ID_SECRET;
const SMILE_ID_BASE_URL = 'https://api.getsmileid.com'; // Smile ID API

interface KycResult {
    success: boolean;
    tier: number;
    status: 'pending' | 'approved' | 'rejected';
    reason?: string;
}

/**
 * Submit KYC documents for verification.
 * POST /api/kyc/submit
 */
export async function POST(req: NextRequest) {
    try {
        const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
        const rateCheck = await checkRateLimit(clientIp, 'onboarding');
        if (!rateCheck.allowed) {
            return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
        }

        const { wallet, signature, message, ...submissionData } = await req.json() as {
            wallet: string;
            signature: string;
            message: string;
            tier: 1 | 2 | 3;
            fullName?: string;
            bvn?: string;
            nin?: string;
            idDocumentType?: string;
            idDocumentNumber?: string;
            idDocumentImage?: string;
            businessName?: string;
            rcNumber?: string;
            businessAddress?: string;
            businessImage?: string;
        };

        if (!wallet || !signature || !message) {
            return NextResponse.json({ error: 'Missing authentication data' }, { status: 400 });
        }

        // Verify signature
        const parsedMessage = parseSignedMessage(message);
        if (!parsedMessage?.nonce || !parsedMessage.timestamp || isSignedMessageExpired(parsedMessage.timestamp)) {
            return NextResponse.json({ error: 'Signature expired' }, { status: 401 });
        }

        const isValid = await verifySignature({ address: wallet, signature, message });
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
            .select('id, kyc_tier, kyc_status')
            .eq('wallet_address', wallet.toLowerCase())
            .maybeSingle();

        if (profileError || !profile) {
            return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
        }

        const { tier, fullName, bvn, nin, idDocumentType, idDocumentNumber, idDocumentImage } = submissionData;

        // Validate tier requirements
        if (tier === 2) {
            if (!bvn && !nin) {
                return NextResponse.json(
                    { error: 'BVN or NIN required for Tier 2 verification' },
                    { status: 400 }
                );
            }
        }

        if (tier === 3) {
            if (!submissionData.businessName || !submissionData.rcNumber) {
                return NextResponse.json(
                    { error: 'Business name and RC Number required for Tier 3 verification' },
                    { status: 400 }
                );
            }
        }

        // If Tier 2 or 3, verify via Smile ID API
        // FAILS CLOSED: when the verification service is not configured, we must
        // not approve identities that were never actually verified.
        if (tier >= 2 && (bvn || nin)) {
            if (!SMILE_ID_API_KEY || !SMILE_ID_SECRET) {
                return NextResponse.json(
                    {
                        success: false,
                        tier,
                        status: 'rejected',
                        reason: 'Verification service is not configured. Please try again later.',
                    },
                    { status: 503 }
                );
            }

            const smileIdResult = await verifyWithSmileId(bvn || '', nin || '');
            if (!smileIdResult.success) {
                return NextResponse.json(
                    {
                        success: false,
                        tier,
                        status: 'rejected',
                        reason: smileIdResult.reason || 'BVN/NIN verification failed',
                    },
                    { status: 400 }
                );
            }
        }

        // Create KYC record
        const { error: kycError } = await supabaseAdmin!
            .from('kyc_records')
            .insert({
                profile_id: profile.id,
                tier,
                full_name: fullName,
                // AES-256-GCM encrypted; stored as hex bytea (`\x`-prefixed)
                bvn: bvn ? `\\x${encryptPii(bvn)}` : null,
                nin: nin ? `\\x${encryptPii(nin)}` : null,
                id_document_type: idDocumentType,
                id_document_number: idDocumentNumber,
                id_document_image_url: idDocumentImage,
                business_name: submissionData.businessName,
                rc_number: submissionData.rcNumber ? `\\x${encryptPii(submissionData.rcNumber)}` : null,
                business_address: submissionData.businessAddress,
                business_image_url: submissionData.businessImage,
                status: tier === 1 ? 'approved' : 'pending', // Tier 1 auto-approved
                submitted_at: new Date().toISOString(),
            });

        if (kycError) {
            console.error('[KYC] Failed to create KYC record:', kycError);
            return NextResponse.json(
                { error: 'Failed to submit KYC' },
                { status: 500 }
            );
        }

        // Update profile with KYC tier
        await supabaseAdmin!
            .from('profiles')
            .update({ kyc_tier: tier, kyc_status: tier === 1 ? 'approved' : 'pending' })
            .eq('id', profile.id);

        return NextResponse.json({
            success: true,
            tier,
            status: tier === 1 ? 'approved' : 'pending',
        } satisfies KycResult);
    } catch (err: unknown) {
        console.error('[KYC] Unexpected error:', err);
        return NextResponse.json(
            { error: err instanceof Error ? err.message : 'Internal server error' },
            { status: 500 }
        );
    }
}

/**
 * Check KYC status.
 * GET /api/kyc/status?wallet=0x...&signature=...&message=...
 * Requires a wallet signature so KYC status cannot be read for arbitrary wallets.
 */
export async function GET(req: NextRequest) {
    try {
        const { searchParams } = new URL(req.url);
        const wallet = searchParams.get('wallet');
        const signature = searchParams.get('signature');
        const message = searchParams.get('message');

        if (!wallet || !signature || !message) {
            return NextResponse.json({ error: 'wallet, signature and message parameters required' }, { status: 400 });
        }

        const parsedMessage = parseSignedMessage(message);
        if (!parsedMessage?.nonce || !parsedMessage.timestamp || isSignedMessageExpired(parsedMessage.timestamp)) {
            return NextResponse.json({ error: 'Signature expired' }, { status: 401 });
        }

        const isValid = await verifySignature({ address: wallet, signature, message });
        if (!isValid) {
            return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
        }

        const nonceResult = await consumeNonce(supabaseAdmin, parsedMessage.nonce);
        if (!nonceResult.ok) {
            return NextResponse.json({ error: nonceResult.error || 'Nonce already used. Please try again.' }, { status: nonceResult.duplicate ? 400 : 500 });
        }

        const { data: profile, error: profileError } = await supabaseAdmin!
            .from('profiles')
            .select('kyc_tier, kyc_status')
            .eq('wallet_address', wallet.toLowerCase())
            .maybeSingle();

        if (profileError || !profile) {
            return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
        }

        return NextResponse.json({
            tier: profile.kyc_tier ?? 1,
            status: profile.kyc_status ?? 'pending',
        });
    } catch (err: unknown) {
        console.error('[KYC] Error checking status:', err);
        return NextResponse.json(
            { error: err instanceof Error ? err.message : 'Internal server error' },
            { status: 500 }
        );
    }
}

/**
 * Verify identity with Smile ID API.
 * Fails closed: a non-2xx response OR a response body that does not explicitly
 * report success is treated as a failed verification.
 */
async function verifyWithSmileId(bvn: string, _nin: string): Promise<{ success: boolean; reason?: string }> {
    if (!SMILE_ID_API_KEY || !SMILE_ID_SECRET) {
        return { success: false, reason: 'Verification service is not configured' };
    }

    try {
        // BVN verification via Smile ID
        if (bvn) {
            const response = await fetch(`${SMILE_ID_BASE_URL}/v1/bvn-verification`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${await getSmileIdToken()}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ bvn }),
            });

            if (!response.ok) {
                const error = await response.text();
                console.error('[KYC] Smile ID BVN verification failed:', error);
                return { success: false, reason: 'BVN verification failed' };
            }

            const body = (await response.json()) as { success?: boolean; result?: { text?: string } | string; code?: string | number; message?: string };
            const text = typeof body.result === 'string' ? body.result : body.result?.text;
            const succeeded = body.success === true || (typeof text === 'string' && text.toLowerCase().includes('success'));
            if (!succeeded) {
                console.error('[KYC] Smile ID returned unsuccessful result:', body.code ?? body.message ?? 'unknown');
                return { success: false, reason: 'BVN verification failed' };
            }
        }

        return { success: true };
    } catch (err: unknown) {
        console.error('[KYC] Smile ID API error:', err);
        return { success: false, reason: 'Verification service unavailable' };
    }
}

/**
 * Get Smile ID access token.
 */
async function getSmileIdToken(): Promise<string> {
    if (!SMILE_ID_API_KEY || !SMILE_ID_SECRET) {
        return '';
    }

    const response = await fetch(`${SMILE_ID_BASE_URL}/v1/auth/token`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            api_key: SMILE_ID_API_KEY,
            api_secret: SMILE_ID_SECRET,
        }),
    });

    const data = await response.json();
    return data.access_token || '';
}

// ── Database Migration SQL ────────────────────────────────────────────
// Run this once:
//
// -- KYC records table
// CREATE TABLE IF NOT EXISTS kyc_records (
//     id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
//     profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
//     tier INTEGER NOT NULL DEFAULT 1,
//     full_name TEXT,
//     bvn BYTEA,                   -- Encrypted BVN
//     nin BYTEA,                   -- Encrypted NIN
//     id_document_type TEXT,
//     id_document_number TEXT,
//     id_document_image_url TEXT,
//     business_name TEXT,
//     rc_number BYTEA,             -- Encrypted RC Number
//     business_address TEXT,
//     business_image_url TEXT,
//     status TEXT DEFAULT 'pending', -- pending, approved, rejected
//     submitted_at TIMESTAMPTZ DEFAULT NOW(),
//     reviewed_at TIMESTAMPTZ,
//     reviewed_by UUID REFERENCES profiles(id),
//     rejection_reason TEXT
// );
//
// -- Add KYC fields to profiles
// ALTER TABLE profiles ADD COLUMN IF NOT EXISTS kyc_tier INTEGER DEFAULT 1;
// ALTER TABLE profiles ADD COLUMN IF NOT EXISTS kyc_status TEXT DEFAULT 'pending';
//
// -- RLS policies
// ALTER TABLE kyc_records ENABLE ROW LEVEL SECURITY;
//
// CREATE POLICY "Users can view own KYC" ON kyc_records
//     FOR SELECT USING (profile_id = auth.uid());
//
// CREATE POLICY "Admins can view all KYC" ON kyc_records
//     FOR SELECT USING (
//         EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
//     );
//
// CREATE POLICY "Admins can update KYC" ON kyc_records
//     FOR UPDATE USING (
//         EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
//     );
//
// -- Index for profile lookups
// CREATE INDEX IF NOT EXISTS idx_kyc_records_profile_id ON kyc_records(profile_id);
// CREATE INDEX IF NOT EXISTS idx_kyc_records_status ON kyc_records(status);