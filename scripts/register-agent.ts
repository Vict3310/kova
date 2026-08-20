/**
 * KOVA-Arbitrator ERC-8004 Agent Registration Script
 *
 * Run once to mint KOVA's AI Agent identity on the Celo registry.
 * After running, copy the printed TOKEN_ID into your .env.local as ERC8004_TOKEN_ID.
 *
 * Usage:
 *   npx ts-node --project tsconfig.json scripts/register-agent.ts
 *
 * Prerequisites:
 *   - AGENT_WALLET_PRIVATE_KEY in .env.local (wallet needs ~0.1 CELO for gas)
 *   - THIRDWEB_SECRET_KEY in .env.local
 */

import { createThirdwebClient, getContract, prepareContractCall, sendTransaction, readContract } from "thirdweb";
import { privateKeyToAccount } from "thirdweb/wallets";
import { celoSepoliaTestnet } from "thirdweb/chains";
import * as fs from "fs";
import * as path from "path";

// Minimal .env loader (dotenv is not installed)
const envPath = path.resolve(process.cwd(), ".env.local");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf-8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex === -1) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let value = trimmed.slice(eqIndex + 1).trim();
    // Strip surrounding quotes
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

// ERC-8004 Registry on Celo Alfajores (Testnet)
// Source: https://eips.ethereum.org/EIPS/eip-8004
const ERC8004_REGISTRY_ADDRESS = "0x8004000000000000000000000000000000000001";

const ERC8004_REGISTRY_ABI = [
  {
    name: "register",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "agentAddress", type: "address" },
      { name: "metadataURI", type: "string" },
    ],
    outputs: [{ name: "tokenId", type: "uint256" }],
  },
  {
    name: "getAgentInfo",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "tokenId", type: "uint256" }],
    outputs: [
      { name: "agentAddress", type: "address" },
      { name: "metadataURI", type: "string" },
      { name: "reputation", type: "uint256" },
    ],
  },
] as const;

// KOVA-Arbitrator agent metadata
const AGENT_METADATA = {
  name: "KOVA-Arbitrator",
  version: "1.0.0",
  description:
    "An autonomous P2P escrow dispute resolution agent for the KOVA protocol. Evaluates physical device trade disputes using GPT-4o vision analysis and executes on-chain settlement via resolveDispute() on Celo.",
  capabilities: [
    "dispute_resolution",
    "vision_analysis",
    "on_chain_execution",
    "escrow_management",
  ],
  endpoint: `${process.env.NEXT_PUBLIC_APP_URL || "https://kova.app"}/api/agents/arbitrate`,
  chain: "celo",
  chainId: 42220,
  contract: "0xC181C490908341aFCE80Ee337b2347E4A73EB064",
  autonomyThreshold: 0.85,
  pricing: {
    currency: "cUSD",
    perArbitration: "0.05",
  },
};

async function registerAgent() {
  const secretKey = process.env.THIRDWEB_SECRET_KEY;
  const privateKey = process.env.AGENT_WALLET_PRIVATE_KEY;

  if (!secretKey || !privateKey) {
    console.error("❌ Missing THIRDWEB_SECRET_KEY or AGENT_WALLET_PRIVATE_KEY in .env.local");
    process.exit(1);
  }

  console.log("🤖 KOVA-Arbitrator ERC-8004 Registration");
  console.log("==========================================");

  const client = createThirdwebClient({ secretKey });
  const account = privateKeyToAccount({ client, privateKey: privateKey as `0x${string}` });

  console.log(`📍 Agent Wallet: ${account.address}`);
  console.log(`🌐 Network: Celo Alfajores (Testnet)`);
  console.log(`📋 Metadata:`, JSON.stringify(AGENT_METADATA, null, 2));

  // In a real deployment, upload metadata to IPFS and use the IPFS URI
  // For the hackathon, we use a data URI with the JSON inline
  const metadataURI = `data:application/json;base64,${Buffer.from(
    JSON.stringify(AGENT_METADATA)
  ).toString("base64")}`;

  console.log("\n⏳ Registering on ERC-8004 registry...");

  try {
    const contract = getContract({
      client,
      address: ERC8004_REGISTRY_ADDRESS,
      chain: celoSepoliaTestnet,
      abi: ERC8004_REGISTRY_ABI,
    });

    const transaction = prepareContractCall({
      contract,
      method: "register",
      params: [account.address, metadataURI],
    });

    const result = await sendTransaction({ transaction, account });

    console.log("\n✅ Agent Registered Successfully!");
    console.log(`🔗 TX Hash: ${result.transactionHash}`);
    console.log(
      `🔍 Celo Explorer: https://explorer.celo.org/alfajores/tx/${result.transactionHash}`
    );
    console.log(
      `📊 8004scan: https://8004scan.io/agent/${account.address}`
    );
    console.log(
      "\n📝 ACTION REQUIRED: Add the following to your .env.local:"
    );
    console.log(`ERC8004_TOKEN_ID=<token_id_from_tx_receipt>`);
    console.log(`AGENT_WALLET_ADDRESS=${account.address}`);
  } catch (err: any) {
    // Registry may not be deployed on testnet yet — print the metadata for manual submission
    console.warn("\n⚠️  On-chain registration failed (registry may not be live on testnet).");
    console.warn(`Error: ${err.message}`);
    console.log("\n📋 Submit this metadata manually at https://8004scan.io/register:");
    console.log(JSON.stringify(AGENT_METADATA, null, 2));
    console.log(`\n🔑 Agent Wallet Address: ${account.address}`);
  }
}

registerAgent().catch(console.error);
