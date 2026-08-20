/**
 * KOVA-Arbitrator ERC-8004 One-Shot Registration Script
 * Run: node scripts/register-now.mjs
 */
import { createThirdwebClient, getContract, prepareContractCall, sendTransaction } from "thirdweb";
import { privateKeyToAccount } from "thirdweb/wallets";
import { celoSepoliaTestnet } from "thirdweb/chains";

const THIRDWEB_SECRET_KEY = process.env.THIRDWEB_SECRET_KEY; // set in your environment
const PRIVATE_KEY = process.env.DEALER_PRIVATE_KEY; // set in your environment
const AGENT_ADDRESS = "0xF4473dD4Cf3282B35572Adaa5087aC33EBCC0fcd";
const LIVE_URL = "https://kova-quickdb-ba49fadf.quikdb.net";

// Known ERC-8004 registry on Celo Alfajores
const ERC8004_REGISTRY = "0x37dD23Ab1885982F789A2D6400B583B8aE09223d";

const ERC8004_ABI = [
  {
    name: "registerAgent",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      { name: "agentAddress", type: "address" },
      { name: "metadataURI",  type: "string" },
    ],
    outputs: [{ name: "tokenId", type: "uint256" }],
  },
];

const AGENT_METADATA = {
  name: "KOVA-Arbitrator",
  version: "1.0.0",
  description:
    "Autonomous P2P escrow dispute resolution agent for the KOVA protocol on Celo. " +
    "Evaluates physical device trade disputes and executes on-chain settlement via resolveDispute().",
  capabilities: ["dispute_resolution", "vision_analysis", "on_chain_execution", "escrow_management"],
  endpoint: `${LIVE_URL}/api/agents/arbitrate`,
  chain: "celo-alfajores",
  chainId: 44787,
  contract: "0xC181C490908341aFCE80Ee337b2347E4A73EB064",
  autonomyThreshold: 0.85,
  pricing: { currency: "cUSD", perArbitration: "0.05" },
  agentAddress: AGENT_ADDRESS,
};

async function main() {
  console.log("━".repeat(60));
  console.log("  🤖  KOVA-Arbitrator  ·  ERC-8004 Registration");
  console.log("━".repeat(60));
  console.log(`  Network  :  Celo Alfajores (Testnet)`);
  console.log(`  Registry :  ${ERC8004_REGISTRY}`);
  console.log(`  Agent    :  ${AGENT_ADDRESS}`);
  console.log(`  Endpoint :  ${AGENT_METADATA.endpoint}`);
  console.log("━".repeat(60));

  const client = createThirdwebClient({ secretKey: THIRDWEB_SECRET_KEY });
  const account = privateKeyToAccount({ client, privateKey: PRIVATE_KEY });
  console.log(`\n  Wallet confirmed: ${account.address}`);

  const metadataURI =
    "data:application/json;base64," +
    Buffer.from(JSON.stringify(AGENT_METADATA, null, 2)).toString("base64");

  console.log("\n⏳  Sending registration transaction to Celo Alfajores...\n");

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
    console.log("\n🎯  Use the 8004scan link in your hackathon tweet!");

  } catch (err) {
    console.warn("\n⚠️   On-chain registration failed. Printing details for manual submission.\n");
    console.warn("    Error:", err.message ?? err);
    console.log("\n── Manual Registration ─────────────────────────────────");
    console.log("   Visit: https://8004scan.io/register");
    console.log("\n   Agent wallet address:");
    console.log(`   ${AGENT_ADDRESS}`);
    console.log("\n   Metadata JSON to paste:");
    console.log(JSON.stringify(AGENT_METADATA, null, 2));
    console.log(`\n   Live endpoint: ${AGENT_METADATA.endpoint}`);
  }
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
