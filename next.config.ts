import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // StrictMode disabled due to thirdweb wallet provider double-initialization issues on Celo chain.
  // The wallet connection state (useActiveAccount) resets on StrictMode double-render,
  // causing wallets to disconnect unexpectedly. This is a known thirdweb incompatibility.
  // Re-enable when thirdweb fixes this upstream.
  reactStrictMode: false,
  output: 'standalone',
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          {
            key: 'X-Frame-Options',
            value: 'DENY',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload',
          },
          {
            key: 'Content-Security-Policy',
            value: process.env.NODE_ENV === 'production' 
              ? "default-src 'self'; script-src 'self' 'unsafe-inline' https://apis.google.com https://*.thirdweb.com https://*.walletconnect.org https://js.paystack.co; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: https:; font-src 'self' data: https://fonts.gstatic.com; connect-src 'self' wss: https://*.supabase.co https://*.thirdweb.com https://api.paystack.co https://api.coingecko.com https://*.walletconnect.org https://*.metamask.io; frame-src 'self' https://*.thirdweb.com https://*.walletconnect.org https://checkout.paystack.com https://js.paystack.co; frame-ancestors 'none';"
              : "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' https://apis.google.com https://*.thirdweb.com https://*.walletconnect.org https://js.paystack.co; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: https:; font-src 'self' data: https://fonts.gstatic.com; connect-src 'self' wss: https://*.supabase.co https://*.thirdweb.com https://api.paystack.co https://api.coingecko.com https://*.walletconnect.org https://*.metamask.io; frame-src 'self' https://*.thirdweb.com https://*.walletconnect.org https://checkout.paystack.com https://js.paystack.co; frame-ancestors 'none';"
            // Note: 'unsafe-eval' is required in development for React's debugging features but 
            // is removed in production for security. Thirdweb and Paystack libraries may also
            // require it, so monitor for any production CSP violations.
          }
        ],
      },
    ];
  },
};

export default nextConfig;
