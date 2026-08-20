import { NextRequest, NextResponse } from 'next/server';
import { verifySignature } from 'thirdweb/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeNonce, isSignedMessageExpired, logSecurityEvent, parseSignedMessage } from '@/lib/security';
import { client } from '@/lib/thirdweb';
import { getContract, readContract } from 'thirdweb';
import { celo } from 'thirdweb/chains';
import { SAFETRADE_ABI, SAFETRADE_CONTRACT_ADDRESS } from '@/lib/contracts';

const ETH_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const MAX_BACKSCAN = 20;

/**
 * POST /api/deals/[id]/fund-confirm
 * Body: { wallet, tx_hash, price_celo, signature, message }
 *
 * Called by the buyer AFTER their on-chain createDeal transaction has been
 * mined. The server reads the contract to find the real deal id (instead of
 * trusting a client-side guess), binds buyer_wallet, and moves the deal to
 * 'Funded'. Eliminates the funding race where two concurrent funders could
 * both be assigned the same blockchain_deal_id.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const clientIp = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const rateCheck = await checkRateLimit(clientIp, 'deal-fund');
  if (!rateCheck.allowed) {
    return NextResponse.json({ error: 'Rate limit exceeded. Try again later.' }, { status: 429 });
  }

  try {
    const { id } = await params;
    const { wallet, tx_hash, signature, message } = await req.json();

    if (!id || !wallet || !signature || !message) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    if (!ETH_ADDRESS_RE.test(wallet)) {
      return NextResponse.json({ error: 'Invalid wallet address' }, { status: 400 });
    }

    if (typeof tx_hash === 'string' && !/^0x[a-fA-F0-9]{64}$/.test(tx_hash)) {
      return NextResponse.json({ error: 'Invalid transaction hash' }, { status: 400 });
    }

    // ── Signature + nonce ───────────────────────────────────────────────
    const parsed = parseSignedMessage(message);
    if (!parsed?.nonce || !parsed.timestamp || isSignedMessageExpired(parsed.timestamp)) {
      return NextResponse.json({ error: 'Signature expired' }, { status: 401 });
    }

    const isValid = await verifySignature({ client, address: wallet, signature, message });
    if (!isValid) {
      await logSecurityEvent(supabaseAdmin, 'fund_confirm_signature_rejected', { dealId: id, wallet }, { actorWallet: wallet, severity: 'warn' });
      return NextResponse.json({ error: 'Invalid signature: wallet ownership verification failed' }, { status: 401 });
    }

    const nonceResult = await consumeNonce(supabaseAdmin, parsed.nonce);
    if (!nonceResult.ok) {
      return NextResponse.json({ error: nonceResult.error || 'Nonce already used. Please try again.' }, { status: nonceResult.duplicate ? 400 : 500 });
    }

    // ── Fetch the deal ──────────────────────────────────────────────────
    const { data: deal, error: dealError } = await supabaseAdmin!
      .from('deals')
      .select('id, safe_link_id, status, item_name, price_naira, price_celo, vendor_wallet')
      .eq('safe_link_id', id)
      .maybeSingle();

    if (dealError || !deal) {
      return NextResponse.json({ error: 'Deal not found' }, { status: 404 });
    }

    if (deal.status !== 'Pending') {
      return NextResponse.json({ success: true, status: deal.status });
    }

    const contractAddress = process.env.SAFETRADE_CONTRACT_ADDRESS || SAFETRADE_CONTRACT_ADDRESS;
    if (!contractAddress || contractAddress.startsWith('REPLACE_WITH')) {
      return NextResponse.json({ error: 'Contract address not configured' }, { status: 500 });
    }

    // ── Resolve the real on-chain deal id ───────────────────────────────
    // The last created deal is the highest id whose buyer matches this
    // wallet and which is still in 'Created' state.
    const contract = getContract({ client, address: contractAddress, chain: celo, abi: SAFETRADE_ABI });

    const dealCount = Number(await readContract({ contract, method: 'dealCount', params: [] }));
    if (dealCount <= 0) {
      return NextResponse.json({ error: 'On-chain funding not detected' }, { status: 400 });
    }

    let foundBlockchainDealId: number | null = null;
    for (let i = dealCount; i > Math.max(0, dealCount - MAX_BACKSCAN); i--) {
      const onChain = await readContract({ contract, method: 'getDeal', params: [BigInt(i)] });
      const arr = onChain as unknown as ReadonlyArray<unknown>;
      const buyer = String(arr[0] ?? '').toLowerCase();
      const status = Number(arr[4]);
      if (buyer === wallet.toLowerCase() && status === 0) {
        foundBlockchainDealId = i;
        break;
      }
    }

    if (foundBlockchainDealId === null) {
      await logSecurityEvent(supabaseAdmin, 'fund_confirm_not_detected', { dealId: id, wallet, dealCount }, { actorWallet: wallet, severity: 'warn' });
      return NextResponse.json({ error: 'On-chain funding transaction not found for this wallet' }, { status: 400 });
    }

    // ── Atomic update: Pending → Funded, bind buyer + blockchain id ─────
    const { error: updateError } = await supabaseAdmin!
      .from('deals')
      .update({
        status: 'Funded',
        buyer_wallet: wallet.toLowerCase(),
        blockchain_deal_id: foundBlockchainDealId,
      })
      .eq('id', deal.id)
      .eq('status', 'Pending');

    if (updateError) {
      console.error('[FundConfirm] Status update error:', updateError);
      return NextResponse.json({ error: 'Database update failed' }, { status: 500 });
    }

    await logSecurityEvent(supabaseAdmin, 'fund_confirm_completed', { dealId: id, wallet, blockchainDealId: foundBlockchainDealId }, { actorWallet: wallet, severity: 'info' });
    return NextResponse.json({ success: true, status: 'Funded', blockchain_deal_id: foundBlockchainDealId });
  } catch (err: unknown) {
    console.error('[FundConfirm] Error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}