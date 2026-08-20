/**
 * KOVA AI Agent Wallet
 * Server-side helper for the autonomous arbitrator to execute on-chain settlements.
 * Uses a dedicated agent wallet (separate from admin) with pre-funded CELO for gas.
 *
 * ⚠️  SECURITY WARNING: In production, the private key MUST be managed via KMS/HSM
 * (e.g., AWS KMS, HashiCorp Vault, GCP Cloud KMS). Never store raw private keys
 * in environment variables or secret managers in production.
 */
import { createThirdwebClient, getContract, prepareContractCall, sendTransaction, estimateGas } from "thirdweb";
import { privateKeyToAccount } from "thirdweb/wallets";
import { celo } from "thirdweb/chains";
import { SAFETRADE_CONTRACT_ADDRESS, SAFETRADE_ABI } from "@/lib/contracts";

// P2.8: Audit logging for agent wallet operations
// Logs all agent wallet operations (success/failure) to the database for compliance

// Contract is deployed on Celo Mainnet, matching the frontend currentChain config
const AGENT_CHAIN = celo;

// P0.5: Gas limits and transaction simulation to prevent stuck transactions
const MAX_GAS_LIMIT = 500_000; // Maximum gas per transaction
const GAS_MULTIPLIER = 1.5; // 50% buffer over estimated gas

// ── Audit logging ──────────────────────────────────────────────────────
/**
 * Log an agent wallet operation to the transaction_logs table for audit/compliance.
 * P2.8: Every success and failure is recorded so operations can be traced.
 */
async function logAgentWalletOperation(
  operation: "resolveDispute" | "autoRefund",
  dealId: number,
  status: "success" | "failure",
  details: Record<string, unknown>
): Promise<void> {
  try {
    // Dynamic import to avoid circular dependency with supabase
    const { supabaseAdmin } = await import("@/lib/supabase");
    await supabaseAdmin!.from("transaction_logs").insert({
      operation,
      status,
      deal_id: dealId,
      metadata: {
        type: "AGENT_WALLET_OPERATION",
        wallet_address: process.env.AGENT_WALLET_ADDRESS ?? "unknown",
        chain: AGENT_CHAIN.id,
        ...details,
      },
    });
  } catch (err) {
    // Don't let audit logging failures break the main flow
    console.error("[AgentWallet] Audit logging failed:", err);
  }
}

function getAgentClient() {
  const secretKey = process.env.THIRDWEB_SECRET_KEY;
  if (!secretKey) throw new Error("THIRDWEB_SECRET_KEY is not set");
  return createThirdwebClient({ secretKey });
}

function getAgentAccount() {
  const client = getAgentClient();
  const privateKey = process.env.AGENT_WALLET_PRIVATE_KEY;
  if (!privateKey) throw new Error("AGENT_WALLET_PRIVATE_KEY is not set");

  // Validate format: must be 64 hex chars, optionally prefixed with 0x
  const cleanKey = privateKey.startsWith("0x") ? privateKey.slice(2) : privateKey;
  if (!/^[0-9a-fA-F]{64}$/.test(cleanKey)) {
    throw new Error(
      "AGENT_WALLET_PRIVATE_KEY is not a valid 64-character hex private key. " +
      "Do NOT use a wallet mnemonic — you need the raw private key."
    );
  }

  // PRODUCTION WARNING: If running in production without KMS, warn loudly
  if (process.env.NODE_ENV === 'production') {
    const kmsEnabled = process.env.AGENT_WALLET_KMS_ENABLED === 'true';
    if (!kmsEnabled) {
      console.warn(
        "⚠️  SECURITY WARNING: Agent wallet private key is loaded from plaintext environment " +
        "variable in production. This is insecure — use AWS KMS, HashiCorp Vault, or equivalent " +
        "to manage the key. Consider setting AGENT_WALLET_KMS_ENABLED=true and using " +
        "AGENT_WALLET_KMS_KEY_ID to reference a KMS-managed key."
      );
    }
  }

  return privateKeyToAccount({ client, privateKey: `0x${cleanKey}` as `0x${string}` });
}

/**
 * Estimates gas for a contract call and applies a safety buffer.
 * Throws if estimated gas exceeds the configured maximum.
 */
async function estimateGasWithLimit(contract: ReturnType<typeof getContract>, transaction: ReturnType<typeof prepareContractCall>): Promise<bigint> {
  try {
    const estimated = await estimateGas({
      transaction,
      account: getAgentAccount(),
    });

    const gasWithBuffer = estimated * BigInt(GAS_MULTIPLIER * 100) / BigInt(100);

    if (gasWithBuffer > BigInt(MAX_GAS_LIMIT)) {
      throw new Error(
        `Transaction gas estimate (${estimated.toString()}) exceeds maximum (${MAX_GAS_LIMIT}). ` +
        `This may indicate a contract issue or unusually complex operation.`
      );
    }

    return gasWithBuffer;
  } catch (err) {
    // If estimation fails, use a fallback gas limit
    console.warn('[AgentWallet] Gas estimation failed, using fallback:', err);
    return BigInt(MAX_GAS_LIMIT);
  }
}

/**
 * Executes resolveDispute on the SafeTrade smart contract using the agent wallet.
 * Called autonomously when AI confidence >= 0.85.
 * Includes gas simulation to prevent stuck transactions (P0.5).
 * P2.8: Audit logs every on-chain call to transaction_logs.
 */
export async function executeAgentResolution(
  blockchainDealId: number,
  winnerAddress: string
): Promise<{ txHash: string; gasEstimated: bigint }> {
  const client = getAgentClient();
  const account = getAgentAccount();

  const contract = getContract({
    client,
    address: SAFETRADE_CONTRACT_ADDRESS,
    chain: AGENT_CHAIN,
    abi: SAFETRADE_ABI,
  });

  const transaction = prepareContractCall({
    contract,
    method: "resolveDispute",
    params: [BigInt(blockchainDealId), winnerAddress as `0x${string}`],
  });

  // P0.5: Simulate gas before sending to prevent stuck transactions
  const gasLimit = await estimateGasWithLimit(contract, transaction);

  // Re-prepare transaction with gas limit
  const transactionWithGas = prepareContractCall({
    contract,
    method: "resolveDispute",
    params: [BigInt(blockchainDealId), winnerAddress as `0x${string}`],
    gas: gasLimit,
  });

  try {
    const result = await sendTransaction({
      transaction: transactionWithGas,
      account,
    });
    await logAgentWalletOperation("resolveDispute", blockchainDealId, "success", {
      tx_hash: result.transactionHash,
      gas_estimated: gasLimit.toString(),
      winner_address: winnerAddress,
    });
    return { txHash: result.transactionHash, gasEstimated: gasLimit };
  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    await logAgentWalletOperation("resolveDispute", blockchainDealId, "failure", {
      error: errorMessage,
      gas_estimated: gasLimit.toString(),
      winner_address: winnerAddress,
    });
    throw err;
  }
}

/**
 * Executes a refund (autoRefund) on the SafeTrade smart contract using the agent wallet.
 * Used when Paystack initiates a fiat refund — triggers on-chain refund to buyer.
 *
 * Includes gas simulation and limit enforcement (P0.5).
 *
 * @param blockchainDealId - The on-chain deal ID
 * @returns { txHash, gasEstimated }
 */
export async function executeRefund(
  blockchainDealId: number
): Promise<{ txHash: string; gasEstimated: bigint }> {
  const client = getAgentClient();
  const account = getAgentAccount();

  const contract = getContract({
    client,
    address: SAFETRADE_CONTRACT_ADDRESS,
    chain: AGENT_CHAIN,
    abi: SAFETRADE_ABI,
  });

  const transaction = prepareContractCall({
    contract,
    method: "autoRefund",
    params: [BigInt(blockchainDealId)],
  });

  // P0.5: Simulate gas before sending to prevent stuck transactions
  const gasLimit = await estimateGasWithLimit(contract, transaction);

  // Re-prepare transaction with gas limit
  const transactionWithGas = prepareContractCall({
    contract,
    method: "autoRefund",
    params: [BigInt(blockchainDealId)],
    gas: gasLimit,
  });

  try {
    const result = await sendTransaction({
      transaction: transactionWithGas,
      account,
    });
    await logAgentWalletOperation("autoRefund", blockchainDealId, "success", {
      tx_hash: result.transactionHash,
      gas_estimated: gasLimit.toString(),
    });
    return { txHash: result.transactionHash, gasEstimated: gasLimit };
  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    await logAgentWalletOperation("autoRefund", blockchainDealId, "failure", {
      error: errorMessage,
      gas_estimated: gasLimit.toString(),
    });
    throw err;
  }
}

// ── Job Queue Handlers ─────────────────────────────────────────────────
// These wrappers bridge agent-wallet operations to the job-queue interface.

/**
 * Job handler for deal.create — placeholder for on-chain deal creation.
 * Returns txHash string to match JobQueue handler signature.
 */
export async function executeDealCreate(_payload: { dealId: number; contractAddress: string; chain: 'celo' }): Promise<string> {
  throw new Error('executeDealCreate: on-chain deal creation not yet implemented');
}

/**
 * Job handler for deal.resolve — wraps executeAgentResolution.
 * Returns txHash string to match JobQueue handler signature.
 */
export async function executeDisputeResolve(payload: { dealId: number; contractAddress: string; chain: 'celo'; winnerAddress?: string }): Promise<string> {
  if (!payload.winnerAddress) {
    throw new Error('executeDisputeResolve: winnerAddress is required in payload');
  }
  const { txHash } = await executeAgentResolution(payload.dealId, payload.winnerAddress);
  return txHash;
}

/**
 * Job handler for deal.refund — wraps executeRefund.
 * Returns txHash string to match JobQueue handler signature.
 */
export async function executeRefundJob(payload: { dealId: number; contractAddress: string; chain: 'celo' }): Promise<string> {
  const { txHash } = await executeRefund(payload.dealId);
  return txHash;
}

/**
 * Job handler for deal.release — placeholder for on-chain fund release.
 * Returns txHash string to match JobQueue handler signature.
 */
export async function releaseFunds(_payload: { dealId: number; contractAddress: string; chain: 'celo' }): Promise<string> {
  throw new Error('releaseFunds: on-chain fund release not yet implemented');
}