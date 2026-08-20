# KOVA — SafeTrade

> Web3 P2P escrow marketplace that makes social-commerce trading fraud-proof.

## Team Members

**Team Spartans**

- Victor
- Samuel
- Chidinma

---

## 🚀 Live Demo

*   **Live Application:** [https://kova.quikdb.net](https://kova.quikdb.net)
*   **Backend API:** [Link to your live backend API endpoint URL, if separate]
*   **Recorded Demo:** [Link to your recorded demo explaining how your solution works using Loom — coming soon]

---

## 🎯 The Problem

> **How might we help buyers and sellers on social commerce trade safely, without the constant fear of fraud, payment loss, or never receiving the product they paid for?**

On platforms like WhatsApp, Instagram, and Twitter, thousands of Naira change hands every day on nothing but trust. Scammers exploit this every single day — buyers pay and never receive goods, sellers ship and never get paid. There is no escrow, no arbitration, and no recourse.

## ✨ Our Solution

**KOVA is a Web3 escrow marketplace that makes P2P trade as safe as shopping on Amazon — while staying as easy as sending money on WhatsApp.**

Every deal is protected by an on-chain smart contract escrow on Celo. The buyer's money is locked in a vault, the seller ships, and only when the buyer confirms receipt does the vault release payment. If anything goes wrong, an AI-powered arbitrator with a 30-minute human veto reviews evidence and makes a fair ruling.

We don't force buyers to live on-chain — we meet them where they are:

- **Pay with CELO** directly from a Web3 wallet
- **Pay with Bank Details** via Wema ALATPay — a direct-debit rail that sends an OTP to the buyer's phone, protected by an intent ledger, replay-proof wallet signing, and hashed PII
- **Instant funding, release, and refunds** tracked end-to-end with receipts

The result: a trust layer for Nigerian commerce that works for crypto-native users *and* everyday bank users.

---

## 🛠️ Tech Stack

*   **Frontend:** Next.js 15 (App Router), React, Tailwind CSS
*   **Backend:** Next.js API Routes / Serverless Functions
*   **Database:** PostgreSQL via Supabase (Row-Level Security, RPC functions, realtime)
*   **Blockchain:** Celo (Solidity escrow contract — 1.5% fee, 30-day timeout, auto-refund)
*   **Payments:** Paystack (cards), Wema ALATPay (bank direct debit)
*   **AI:** Google Gemini (automated dispute arbitration)
*   **Web3:** thirdweb (wallet connect, contract interaction)
*   **Deployment:** Vercel / Docker

---

## ⚙️ How to Set Up and Run Locally

1.  Clone the repository:
    ```bash
    git clone https://github.com/Wema-Hackaholics-Hackathon/wema-hackaholics7-0-hackathon-yabatech-project-spartans.git
    ```
2.  Navigate to the project directory:
    ```bash
    cd wema-hackaholics7-0-hackathon-yabatech-project-spartans
    ```
3.  Install dependencies:
    ```bash
    npm install
    ```
4.  Create a `.env.local` file and add the necessary environment variables (see `src/lib/env-validator.ts` for the full list):
    ```
    NEXT_PUBLIC_SUPABASE_URL=...
    NEXT_PUBLIC_SUPABASE_ANON_KEY=...
    SUPABASE_SERVICE_ROLE_KEY=...
    THIRDWEB_SECRET_KEY=...
    ALATPAY_BASE_URL=https://apibox.alatpay.ng
    ALATPAY_SECRET_KEY=...
    ALATPAY_BUSINESS_ID=...
    GEMINI_API_KEY=...
    ```
5.  Run the development server:
    ```bash
    npm run dev
    ```
6.  Apply the database migrations in `migrations/` to your Supabase project, then open `http://localhost:3000`.

---

## 🔐 Security Highlights

- Wallet-signature + nonce authentication on every sensitive API route (replay-proof)
- On-chain escrow with atomic status transitions, 30-day auto-refund
- AI arbitration with human veto within 30 minutes
- PII (bank accounts) stored only as SHA-256 hashes
- Security-event logging on every rejected signature, reference-reuse, and rate-limit breach
- Rate limiting and idempotent webhooks throughout