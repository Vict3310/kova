# Shipping Plan: SafeTrade (KOVA Protocol)

## 1. Idea Validation
**Problem**: Hardware merchants (especially in Computer Village, Lagos) frequently fall victim to chargeback frauds, fake bank transfers, and "pay-on-delivery" scams when selling expensive gadgets (laptops, phones) to online buyers or new customers.
**Target User**: Independent smartphone and electronics vendors in local tech hubs who want the reach of online sales without the risk of being scammed on delivery.
**Current Solution vs Ours**: Currently, merchants rely on either blind trust (risking lost goods) or mandate physical store visits (losing online sales). SafeTrade solves this by acting as a decentralized, smart-contract-powered escrow system combined with traditional fiat gateways, ensuring funds are locked before goods are shipped and only released upon successful delivery.
**Validation**: Through discussions with merchants in Lagos, the primary friction point for adopting escrow is the volatility of crypto. SafeTrade abstracts this by locking a stablecoin equivalent (cUSD) or via Paystack, making the escrow secure while feeling like a traditional payment to the merchant.

## 2. Target Audience
Our ideal user is "Chidi," a 28-year-old freelance phone vendor in Computer Village.
- **Pain Point**: He loses 2-3 sales a week because buyers far away refuse to pay before delivery, and he refuses to send phones without payment.
- **Where they hang out**: WhatsApp market groups, local electronics vendor unions, Twitter/X tech sales threads.
- **Why they will switch**: SafeTrade removes the standoff. The buyer pays into the SafeTrade smart contract/escrow, Chidi sees the locked funds, ships the phone, and gets paid guaranteed.

## 3. Tech Stack Rationale
- **Next.js (App Router)**: Chose for its robust API route support, allowing us to build both the frontend dashboard and the secure backend endpoints handling webhook verifications all in one repository.
- **Supabase**: Chosen for the database because of its robust Row Level Security (RLS), which is essential when handling sensitive merchant financial details and deal statuses.
- **Thirdweb & Celo**: Celo provides ultra-low gas fees and fast finality, essential for micro-transactions. Thirdweb abstracts the complexity of Web3 wallets, allowing merchants to log in with an email/phone number.
- **QuikDB Compute**: Chosen to deploy the application because of its zero-downtime, community-powered node infrastructure which fits our decentralized ethos perfectly.

## 4. MVP Scope
### Done (Core Features)
- [x] Merchant profile creation and store setup
- [x] Smart Contract Escrow Lock functionality (Buyer deposits funds)
- [x] WhatsApp integration for seamless negotiation links
- [x] Release Funds functionality (Atomic status updates)
- [x] Admin dashboard & AI Arbitration API
- [x] Deployment on QuikDB Compute

### Skipped for v2
- [ ] Multi-currency fiat payouts (Currently restricted to NGN/cUSD logic)
- [ ] Built-in logistics tracking API integration (Currently relies on manual tracking inputs)

## 5. Testing
- **Manual Flow Testing**: We have manually tested the entire lifecycle of a deal—from link generation, buyer deposit, to seller release—using both desktop and mobile views.
- **Automated/Health Testing**: Implemented a `/health` endpoint to ensure QuikDB can actively monitor the container's pulse. 
- **Database Integrity**: Supabase RLS policies and Immutable Triggers have been tested to ensure that once a deal is "Funded", neither the buyer nor seller can maliciously alter the price or wallet addresses.

## 6. Deployment and Monitoring
- **Platform**: Deployed seamlessly on QuikDB Compute via GitHub integration.
- **Health Check**: Added a robust `GET /api/health` endpoint that returns a 200 OK and an ISO timestamp.
- **Secrets Management**: All sensitive keys (Supabase Service Role, Paystack Secret, RPC URLs) are securely injected using QuikDB's AES-256-GCM encrypted environment variables dashboard, meaning absolutely zero hardcoded secrets in the repo.
- **Custom Config**: Shipped with a `quikdb.json` and `output: 'standalone'` Next.js config to guarantee optimized, explicit resource allocation on QuikDB's nodes.

## 7. Launch Plan
1. **Onboard Beta Testers**: Hand-pick 5 trusted vendors from the Computer Village WhatsApp group to run their first 3 transactions through SafeTrade.
2. **#BuildQuik Visibility**: Post a 2-minute Loom walkthrough on X (Twitter) using the `#BuildQuik` hashtag showing exactly how a phone vendor creates an escrow link and gets paid securely.
3. **QR Code Strategy**: Provide our beta testers with printable QR codes of their SafeTrade links to paste on their physical store glass, converting walk-in haggles into secure, recorded transactions.

## 8. Mainnet Production Readiness
- Follow the launch checklist in [docs/mainnet-production-readiness.md](docs/mainnet-production-readiness.md) before opening the product to real users on Celo mainnet.
- Use production secrets only, do not rely on testnet credentials or test keys, and keep fail-safe protections active until the first live transactions are validated.
