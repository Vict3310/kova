/**
 * KOVA-Arbitrator ERC-8004 Agent Registration
 * Run with: node scripts/register-agent.mjs
 */

import { createThirdwebClient, getContract, prepareContractCall, sendTransaction } from "thirdweb";
import { privateKeyToAccount } from "thirdweb/wallets";
import { celoSepoliaTestnet } from "thirdweb/chains";
import { readFileSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

// Load .env.local manually
const __dirname = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(__dirname, "../.env.local");
const envContent = readFileSync(envPath, "utf-8");

const env = {};
for (const line of envContent.split("\n")) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) continue;
  const [key, ...rest] = trimmed.split("=");
  if (key) env[key.trim()] = rest.join("=").trim();
}

// ── Validate required env vars ───────────────────────────────────────────────
const THIRDWEB_SECRET_KEY = env["THIRDWEB_SECRET_KEY"];
const AGENT_WALLET_PRIVATE_KEY = env["AGENT_WALLET_PRIVATE_KEY"];
const AGENT_WALLET_ADDRESS = env["AGENT_WALLET_ADDRESS"];
const APP_URL = env["NEXT_PUBLIC_APP_URL"] || "https://kova-quickdb-ba49fadf.quikdb.net";

if (!THIRDWEB_SECRET_KEY) {
  console.error("❌  THIRDWEB_SECRET_KEY is missing from .env.local");
  process.exit(1);
}
if (!AGENT_WALLET_PRIVATE_KEY || AGENT_WALLET_PRIVATE_KEY === "") {
  console.error("❌  AGENT_WALLET_PRIVATE_KEY is missing from .env.local");
  console.error("    Generate one: open MetaMask → Account Details → Export Private Key");
  process.exit(1);
}

// ── Agent metadata ────────────────────────────────────────────────────────────
const AGENT_METADATA = {
  name: "KOVA-Arbitrator",
  version: "1.0.0",
  description:
    "Autonomous P2P escrow dispute resolution agent for the KOVA protocol on Celo. " +
    "Evaluates physical device trade disputes using GPT-4o vision analysis and " +
    "executes on-chain settlement via resolveDispute().",
  capabilities: ["dispute_resolution", "vision_analysis", "on_chain_execution", "escrow_management"],
  endpoint: `${APP_URL}/api/agents/arbitrate`,
  chain: "celo",
  chainId: 44787, // Celo testnet
  contract: "0xC181C490908341aFCE80Ee337b2347E4A73EB064",
  autonomyThreshold: 0.85,
  pricing: { currency: "cUSD", perArbitration: "0.05" },
  agentAddress: AGENT_WALLET_ADDRESS || "pending",
};

// ERC-8004 Registry ABI (minimal)
const ERC8004_ABI = [
  {
    name: "registerAgent",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "agentAddress", type: "address" },
      { name: "metadataURI",  type: "string"  },
    ],
    outputs: [{ name: "tokenId", type: "uint256" }],
  },
] ;

// Known ERC-8004 registry on Celo Alfajores — update if address changes
const ERC8004_REGISTRY = "0x37dD23Ab1885982F789A2D6400B583B8aE09223d";

async function main() {
  console.log("━".repeat(54));
  console.log("  🤖  KOVA-Arbitrator  ·  ERC-8004 Registration");
  console.log("━".repeat(54));
  console.log(`  Network  :  Celo Alfajores (Testnet)`);
  console.log(`  Registry :  ${ERC8004_REGISTRY}`);
  console.log(`  Endpoint :  ${AGENT_METADATA.endpoint}`);
  console.log("━".repeat(54));

  const client = createThirdwebClient({ secretKey: THIRDWEB_SECRET_KEY });

  // Ensure private key has 0x prefix
  const rawKey = AGENT_WALLET_PRIVATE_KEY.startsWith("0x")
    ? AGENT_WALLET_PRIVATE_KEY
    : `0x${AGENT_WALLET_PRIVATE_KEY}`;
  const account = privateKeyToAccount({
    client,
    privateKey: rawKey,
  });

  console.log(`\n  Agent Wallet :  ${account.address}`);

  // Encode metadata as base64 data URI (no IPFS needed for hackathon)
  const metadataURI =
    "data:application/json;base64," +
    Buffer.from(JSON.stringify(AGENT_METADATA, null, 2)).toString("base64");

  console.log("\n⏳  Sending registration transaction...\n");

  try {
    const contract = getContract({
      client,
      address: ERC8004_REGISTRY,
      chain: celoSepoliaTestnet,
      abi: ERC8004_ABI,
    });

    const tx = prepareContractCall({
      contract,
      method: "registerAgent",
      params: [account.address, metadataURI],
    });

    const result = await sendTransaction({ transaction: tx, account });

    console.log("✅  Registration successful!\n");
    console.log(`  TX Hash  :  ${result.transactionHash}`);
    console.log(`  Explorer :  https://explorer.celo.org/alfajores/tx/${result.transactionHash}`);
    console.log(`  8004scan :  https://8004scan.io/agent/${account.address}`);
    console.log("\n📝  Add this to your .env.local:");
    console.log(`  AGENT_WALLET_ADDRESS=${account.address}`);
    console.log("\n  Then tweet your 8004scan link to register for the hackathon!\n");

  } catch (err) {
    // Registry contract may not be live on testnet yet.
    // Print everything needed for manual web registration.
    console.warn("⚠️   On-chain call failed (registry may not be deployed on testnet yet).");
    console.warn("    Error:", err.message ?? err);
    console.log("\n── Manual Registration ─────────────────────────────────");
    console.log("   Visit: https://8004scan.io/register");
    console.log("   Or submit agent details directly to Celo Devs on Telegram.\n");
    console.log("   Your agent wallet address:");
    console.log(`   ${account.address}\n`);
    console.log("   Your agent metadata (copy this JSON):");
    console.log(JSON.stringify(AGENT_METADATA, null, 2));
    console.log("\n   Your public endpoint:");
    console.log(`   ${AGENT_METADATA.endpoint}\n`);
  }
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
