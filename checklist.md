# 🚀 KOVA (SafeTrade) Production Launch Checklist

This checklist is custom-tailored for the specific hybrid Web3, traditional fiat, and security-hardened architecture of the **KOVA Escrow Protocol**. Use this as your step-by-step master plan before deploying to production and onboarding real merchants in Lagos' Computer Village.

---

## ⛓️ 1. Smart Contract & Web3 Checklist (Celo Network)

Before locking real buyer capital on-chain, ensure the Celo smart contract is verified, funded, and secure:

* [ ] **Contract Deployment:** Compile and deploy the finalized `SafeTradeEscrow.sol` to **Celo Mainnet** (moving away from Sepolia testnets).
* [ ] **Ownership Configuration:** Execute `transferOwnership(adminAddress)` to ensure ownership resides with the hardware-secured multi-sig admin wallet, not the developer deployer key.
* [ ] **Contract Verification:** Verify the Solidity source code on **CeloScan** so users can review the open-source logic.
* [ ] **Thirdweb Account Abstraction (AA):**
  * [ ] Verify Thirdweb Client ID is active and restricted only to `kova.com` domains.
  * [ ] Set up and fund the **Gas Sponsorship (Paymaster)** wallet on Thirdweb dashboard to guarantee 100% gasless transactions for users.
* [ ] **MiniPay Compatibility:** Test the layout on **Opera MiniPay** browser to ensure instant Web3 login and zero-friction mobile interactions.
* [x] **ABI Sync:** Verify that the ABI matching the live deployed smart contract is updated in `src/lib/contracts.ts`. *(ABI present in contracts.ts — sync with mainnet deployment address when contract is deployed)*

---

## 🗄️ 2. Supabase & Database Hardening Checklist

Ensure the off-chain Postgres engine is fully locked down and optimized:

* [x] **Row Level Security (RLS):** Triple-check that RLS is active on all tables (`profiles`, `shops`, `deals`, `disputes`, `feedback`). Verify that the "Select", "Insert", and "Update" policies enforce that authenticated wallets can only read/mutate their own data.
* [x] **Immutable Trigger Integrity:** Perform a test on a `Funded` deal inside Supabase dashboard to verify that the `lock_deal_integrity` database trigger blocks any attempts to alter `price_celo`, `vendor_wallet`, `buyer_wallet`, or `safe_link_id`.
* [x] **Atomic Updates Resolution:** Verify the `update_deal_status_atomic` RPC works flawlessly for simultaneous deposits.
* [x] **PII Encryption Check:** Confirm that sensitive merchant details (bank accounts, phone numbers) are correctly encrypted using the `pgcrypto` extension inside postgres.
* [ ] **Credential Rotation:** Disable development/staging credentials and rotate Supabase environment keys.
* [ ] **Daily Backups:** Enable automated database backups on the Supabase production plan.

---

## 💳 3. Web2 Integrations & Webhooks Checklist

Ensure Naira payment gateways and notification bridges are fully operational:

* [ ] **Paystack Production Mode:** Toggle the Paystack dashboard from "Test Mode" to **"Live Mode"** and replace keys in Vercel environment configurations.
* [ ] **Webhook Target Route:** Register your live production URL (e.g. `https://kova.com/api/paystack-webhook`) in the Paystack settings.
* [x] **Replay Protection:** Verify the webhook idempotency logic blocks any duplicated transaction references.
* [ ] **Resend API Configuration:**
  * [ ] Configure your custom sender domain (e.g. `alerts@kova.com`) inside the Resend API dashboard.
  * [ ] Input the live `RESEND_API_KEY` into production environment variables.
  * [ ] Perform a test dispute to ensure admin notification emails are successfully delivered.
* [x] **WhatsApp Click-to-Chat:** Verify the generated dynamic links in `src/lib/whatsapp.ts` map perfectly to vendor/buyer WhatsApp applications on mobile.

---

## 💻 4. Frontend & Mobile UX Polish Checklist

Ensure the cyberpunk console interface feels premium and responds beautifully on physical devices:

* [x] **PWA Configuration:**
  * [x] Confirm the PWA manifest is in place with valid high-resolution app icons.
  * [x] Verify that the custom installation banner is functional on iOS Safari and Android Chrome.
* [x] **Favicon & Brand Identity:** Replaced generic Next.js icons with the custom sleek KOVA minimal logo badge.
* [ ] **Micro-Animations & Viewports:** Verify that all Framer Motion fades, GSAP line triggers, and high-fidelity hovers are fully responsive and smooth on low-end mobile devices (common in target merchant markets).
* [x] **Confetti Trigger:** Verify that successful deal completions trigger `canvas-confetti` celebrations immediately.
* [x] **Offline Guard:** Implement a standard banner advising users if they lose internet connection during a physical handover.

---

## 📈 5. SEO & Search Engine Optimization

Ensure search engines index the platform's custom secure URL patterns:

* [x] **Meta Description & Open Graph:**
  * [x] Review `src/app/layout.tsx` metadata properties.
  * [x] Ensure `og:title`, `og:description`, and `og:image` are populated.
  * [x] Check that `twitter:card` is set to `summary_large_image`.
* [x] **Semantic Structure:** Verify that the landing page (`src/app/page.tsx`) contains exactly one semantic `<h1>` tag.
* [x] **Sitemap Submission:** Generate a production `sitemap.xml` listing core static paths (`/`, `/terms`, `/privacy`) and submit to Google Search Console.
* [x] **Robots.txt Policy:** Deploy a custom `robots.txt` that allows crawling on search-friendly pathways, while explicitly blocking scrapers from scanning sensitive user dashboards (`/dashboard/*`, `/admin/*`, `/deal/*`).

---

## ⚖️ 6. Legal & Trust Compliance Checklist

Since KOVA acts as an escrow system, legal compliance is crucial to build customer trust:

* [x] **Privacy Policy:** Link to a live document detailing exactly how Web3 addresses, phone numbers, and encrypted bank details are managed and stored.
* [x] **Terms of Service:** Publish clear terms specifying:
  * [x] The **1.5% protocol fee** structure on Celo smart contract completions.
  * [x] How **Dispute Arbitration** works (e.g. terms of evidence, 48-hour case review SLA, and the binding nature of the auditor's final verdict).
* [x] **Consent Signature (Account Destruction):** Ensure that the account wipe action in settings requires the merchant to cryptographically sign an intent verification challenge before deleting their account database profile.

---

## 📢 7. Marketing & GTM Launch Strategy

Launch strategy tailored for Computer Village and surrounding physical marketplaces:

* [ ] **Merchant Pilot Program:** Onboard 5-10 trusted smartphone/laptop vendors in Computer Village to run sponsored cUSD test transactions.
* [ ] **Printable Safe-Link QR Templates:** Create sticker designs for vendors to place on their glass showcases containing their KOVA profile QR links.
* [ ] **Community WhatsApp Launch Group:** Have a direct customer support channel live.
* [ ] **Launch Campaign Asset Kit:** Social posts, explainer reels, and banner assets explaining KOVA's "Deposit Naira -> Inspect -> Approve Release" escrow loop under 60 seconds.
