/**
 * KOVA Price Oracle Utility
 * Fetches real-time market data for Celo (CELO)
 */

// Single source of truth for the NGN fallback rate.
// This is ONLY used if the CoinGecko API is unreachable.
// In production, monitor alerts if this fallback is triggered frequently.
export const FALLBACK_CELO_NGN_RATE = 2200;

export const PriceService = {
  async getCeloPriceNGN(): Promise<number> {
    try {
      const response = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=celo&vs_currencies=ngn', {
        next: { revalidate: 60 }, // Cache for 60s on the server
      });
      const data = await response.json();

      if (data?.celo?.ngn) {
        return data.celo.ngn;
      }

      console.warn('[PriceService] CoinGecko returned unexpected data, using fallback rate.');
      return FALLBACK_CELO_NGN_RATE;
    } catch (error) {
      console.error('[PriceService] API unreachable, using fallback rate:', error);
      return FALLBACK_CELO_NGN_RATE;
    }
  }
};
