const { createThirdwebClient, getContract, readContract } = require("thirdweb");
const { celo, celoSepoliaTestnet } = require("thirdweb/chains");

const client = createThirdwebClient({ secretKey: process.env.THIRDWEB_SECRET_KEY });
const contractAddress = '0xC181C490908341aFCE80Ee337b2347E4A73EB064';

const ABI = [
  {
    "inputs": [],
    "name": "dealCount",
    "outputs": [{ "internalType": "uint256", "name": "", "type": "uint256" }],
    "stateMutability": "view",
    "type": "function"
  }
];

async function checkChain(chain, name) {
  try {
    const contract = getContract({ client, address: contractAddress, chain, abi: ABI });
    const count = await readContract({ contract, method: "dealCount" });
    console.log(`${name}: Contract exists! dealCount = ${count.toString()}`);
  } catch (err) {
    console.log(`${name}: Failed to read dealCount. Error: ${err.message.substring(0, 100)}`);
  }
}

async function main() {
  await checkChain(celo, "Celo Mainnet");
  await checkChain(celoSepoliaTestnet, "Celo Sepolia");
}
main();
