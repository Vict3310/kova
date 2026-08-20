import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import ClientLayout from "@/components/ClientLayout";
import { ThirdwebProvider } from "thirdweb/react";
import { ErrorBoundary } from "@/components/ErrorBoundary";

// Validate environment variables on every server-side render
import "@/lib/env-validator";

// Initialize Sentry for client-side error tracking
if (typeof window !== "undefined") {
  try {
    import("@/sentry.client.config").then(m => m.init?.());
  } catch {
    // Sentry not configured — silent fail
  }
}

const inter = Inter({ subsets: ["latin"], variable: "--font-main" });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://safetrade.app"),
  title: "KOVA — Secure Peer-to-Peer Escrow",
  description: "Protect every transaction with KOVA. Escrow protection for high-value physical goods. Trade with confidence.",
  applicationName: "KOVA",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "KOVA",
  },
  icons: {
    apple: [{ url: "/icon-192x192.png", sizes: "192x192", type: "image/png" }],
  },
  openGraph: {
    title: "KOVA — Secure Peer-to-Peer Escrow",
    description: "Protect every transaction with KOVA. Escrow protection for high-value physical goods.",
    images: ["/og-image.png"],
  },
  twitter: {
    card: "summary_large_image",
    title: "KOVA — Secure Every Deal",
    description: "The trust layer for peer-to-peer commerce.",
  }
};

export const viewport = {
  themeColor: "#E34A32",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="manifest" href="/manifest.json" />
      </head>
      <body className={`${inter.variable} bg-[#ECEDEE] text-[#232427] antialiased selection:bg-accent selection:text-white`}>
        <ThirdwebProvider>
          <ErrorBoundary>
            <ClientLayout>
              {children}
            </ClientLayout>
          </ErrorBoundary>
        </ThirdwebProvider>
      </body>
    </html>
  );
}
