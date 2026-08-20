/**
 * Multi-sig Admin Wallet Verification
 * Verifies admin signatures against a Supabase-backed list of multisig signers.
 *
 * A multisig action is authorized when a confirmed signer submits a valid
 * signature for a message that has already accumulated `threshold` confirmations
 * (including their own). The action is identified by a hash of the signed
 * message, so confirmations can never leak between different actions.
 *
 * ⚠️ This module FAILS CLOSED: any database error or missing table results in
 * denial, never approval.
 */

import { verifySignature } from 'thirdweb/auth';
import crypto from 'crypto';
import { supabaseAdmin } from './supabase';

const MULTISIG_SAFE_ADDRESS = process.env.MULTISIG_ADMIN_SAFE_ADDRESS;
const MULTISIG_REQUIRED_CONFIRMATIONS = parseInt(process.env.MULTISIG_REQUIRED_CONFIRMATIONS || '2', 10);
const SAFE_API_BASE = 'https://safe-transaction-celo.safe.global/api/v1';

interface MultisigVerificationResult {
  isValid: boolean;
  error?: string;
  confirmations?: number;
  threshold?: number;
}

function hashMessage(message: string): string {
  return crypto.createHash('sha256').update(message).digest('hex');
}

export async function verifyMultisigAdminSignature(
  walletAddress: string,
  signature: string,
  message: string
): Promise<MultisigVerificationResult> {
  if (!MULTISIG_SAFE_ADDRESS) {
    return { isValid: false, error: 'MULTISIG_ADMIN_SAFE_ADDRESS not configured' };
  }

  if (!supabaseAdmin) {
    return { isValid: false, error: 'Admin database client unavailable' };
  }

  const safeAddress = MULTISIG_SAFE_ADDRESS.toLowerCase();
  const wallet = walletAddress.toLowerCase();
  const messageHash = hashMessage(message);

  // 1. The signature must be cryptographically valid and belong to a confirmed signer.
  const isValidSignature = await verifySignature({ address: walletAddress, signature, message });
  if (!isValidSignature) {
    return { isValid: false, error: 'Invalid signature' };
  }

  const { data: signerRecord, error: signerError } = await supabaseAdmin
    .from('multisig_signers')
    .select('id, is_confirmed')
    .eq('wallet_address', wallet)
    .eq('safe_address', safeAddress)
    .maybeSingle();

  if (signerError) {
    console.error('[Multisig] Signer lookup failed:', signerError.message);
    return { isValid: false, error: 'Multisig signer store unavailable' };
  }
  if (!signerRecord || !signerRecord.is_confirmed) {
    return { isValid: false, error: 'Wallet is not a confirmed signer of the admin multisig' };
  }

  // 2. Load the confirmation record for THIS action (message hash).
  const { data: multisigTx, error: txError } = await supabaseAdmin
    .from('multisig_transactions')
    .select('confirmations, threshold')
    .eq('safe_address', safeAddress)
    .eq('message_hash', messageHash)
    .maybeSingle();

  if (txError) {
    console.error('[Multisig] Transaction lookup failed:', txError.message);
    return { isValid: false, error: 'Multisig transaction store unavailable' };
  }

  const threshold = multisigTx?.threshold ?? MULTISIG_REQUIRED_CONFIRMATIONS;
  const confirmations = (multisigTx?.confirmations ?? 0) + 1;

  // 3. Record this confirmation (first signer creates the action record).
  if (!multisigTx) {
    const { error: insertError } = await supabaseAdmin
      .from('multisig_transactions')
      .insert({
        safe_address: safeAddress,
        message_hash: messageHash,
        message,
        signer_wallet: wallet,
        confirmations: 1,
        threshold,
      });

    if (insertError) {
      console.error('[Multisig] Failed to record confirmation:', insertError.message);
      return { isValid: false, error: 'Failed to record multisig confirmation' };
    }
  } else {
    const { error: updateError } = await supabaseAdmin
      .from('multisig_transactions')
      .update({ confirmations: multisigTx.confirmations + 1, signer_wallet: wallet })
      .eq('safe_address', safeAddress)
      .eq('message_hash', messageHash);

    if (updateError) {
      console.error('[Multisig] Failed to update confirmation count:', updateError.message);
      return { isValid: false, error: 'Failed to update multisig confirmation' };
    }
  }

  return {
    isValid: confirmations >= threshold,
    confirmations,
    threshold,
  };
}

export async function isMultisigSigner(walletAddress: string): Promise<boolean> {
  if (!MULTISIG_SAFE_ADDRESS || !supabaseAdmin) {
    return false;
  }

  const { data, error } = await supabaseAdmin!
    .from('multisig_signers')
    .select('id')
    .eq('wallet_address', walletAddress.toLowerCase())
    .eq('safe_address', MULTISIG_SAFE_ADDRESS.toLowerCase())
    .eq('is_confirmed', true)
    .maybeSingle();

  return !error && !!data;
}

export async function getMultisigTxStatus(txHash: string): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetch(`${SAFE_API_BASE}/multisig-transactions/${txHash}/`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json() as Record<string, unknown>;
  } catch (error: unknown) {
    console.error('Error fetching multisig tx status:', error);
    return null;
  }
}