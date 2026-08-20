const { createThirdwebClient } = require("thirdweb");
const { celo } = require("thirdweb/chains");
const { getWalletBalance } = require("thirdweb/wallets");

const client = createThirdwebClient({ secretKey: process.env.THIRDWEB_SECRET_KEY });

async function main() {
  try {
    const balance = await getWalletBalance({
      client,
      chain: celo,
      address: "0xF4473dD4Cf3282B35572Adaa5087aC33EBCC0fcd"
    });
    console.log(`Agent Wallet Balance on Celo Mainnet: ${balance.displayValue} ${balance.symbol}`);
  } catch (err) {
    console.error("Failed to fetch balance:", err.message);
  }
}
main();
