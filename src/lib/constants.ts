import { FALLBACK_CELO_NGN_RATE } from './prices';

export const EXCHANGE_RATE = FALLBACK_CELO_NGN_RATE; // Used only as UI fallback when live price unavailable
export const SERVICE_FEE_PERCENT = 0.015; // 1.5%
export const MAX_SERVICE_FEE_NAIRA = 2000; // seller's escrow fee capped at ₦2,000
export const PROTOCOL_VERSION = "1.0.0-PROD";

export const ADMIN_WALLET = process.env.ADMIN_WALLET || "";