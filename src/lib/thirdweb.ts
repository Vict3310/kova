import { createThirdwebClient } from "thirdweb";

const clientId = process.env.NEXT_PUBLIC_THIRDWEB_CLIENT_ID || "";

if (!clientId) {
  console.warn("⚠️ Warning: NEXT_PUBLIC_THIRDWEB_CLIENT_ID is missing. Wallet connection features may fail.");
  if (process.env.NODE_ENV !== 'production') {
    throw new Error("NEXT_PUBLIC_THIRDWEB_CLIENT_ID is required in development");
  }
}

export const client = createThirdwebClient({
  clientId: clientId || "placeholder-thirdweb-client-id",
});
