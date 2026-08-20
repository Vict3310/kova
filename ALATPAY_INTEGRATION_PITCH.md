# How KOVA Integrated Wema ALAT — A Pitching Story

> "We didn't build a payment wrapper. We built a **trust layer** on top of a bank rail."
> — the way we talk about the Wema ALAT integration at the hackathon table.

---

## 1. The Opportunity We Saw

Nigerian buyers on social commerce don't live on-chain. They live in bank apps.

If KOVA was going to protect *real* P2P trade, we couldn't just support CELO wallets — we had to let a buyer pay with **the money in their bank account**, the same way they already send money on WhatsApp. That meant finding a rail that could:

- **Debit a Nigerian account directly** (not just accept card payments)
- Send an **OTP to the account holder's phone** — so the person paying is the person who owns the account
- Give us a **verifiable transaction record** we could settle against

Wema ALATPay (`apibox.alatpay.ng`) was the answer. It's a **direct-debit-as-a-service** API: you give it an account number and amount, it pings the account holder with an OTP, and on validation it moves the money. Bank-grade rails, developer-grade API.

---

## 2. What We Built — the "Pay with Bank Details" Flow

We designed it as a **two-step, wallet-signed** flow, because on KOVA *nothing* happens to money without cryptographic authorization:

### Step 1 — Initiate (`POST /api/payments/alatpay/init`)
- The buyer picks **Pay with Bank Details** on the deal page and enters their 10-digit account number
- The browser signs a `FUND:ALATPAY` message with their wallet → the server verifies the signature, consumes the one-time nonce, and rate-limits (5/min)
- Server double-checks the deal is still `Pending` and computes the **exact fee-inclusive amount** (`price × 1.015`) so nobody under- or over-pays
- Calls ALATPay `sendOtp` with `bankCode: 035`, the amount, and `orderId = deal_<id>` → **ALATPay texts an OTP to the account holder's registered phone**

### Step 2 — Validate & Fund (`POST /api/payments/alatpay/validate`)
- The buyer enters the OTP → server verifies a fresh signature, enforces **idempotency** (a transaction ID can only fund one deal), then calls `validateAndPay`
- On success: the deal goes **`Pending → Funded`** atomically, and the intent is marked `settled`

---

## 3. The Security Decisions We're Proudest Of

Anyone can call a payment API. The hard part is making it **impossible to fake**. Three decisions we pitch hardest:

1. **Intent ledger before the rails** — when we initiate an OTP, we *first* record a server-side `alatpay_intents` row (transaction_id, deal_id, exact amount, hashed account number). The webhook can only fund a deal if a matching `pending` intent exists. **A leaked subscription key cannot fabricate a payment for an arbitrary deal.**

2. **PII never stored raw** — the buyer's account number is stored as a **SHA-256 hash**. Even if the database leaks, there's no recoverable bank detail to steal.

3. **Every step is logged** — signature rejections, rejected initiations, reference-reuse attempts, status failures — all recorded as security events in `transaction_logs`, so abuse is visible and auditable.

Plus the boring-but-essential stuff: nonce replay protection, 5-minute message expiry, per-endpoint rate limits, and a webhook that's authenticated by subscription key and deduped through `processed_payments`.

---

## 4. The Webhook — Funding Without User Friction

Payments can settle after the page closes. Our `/api/webhooks/alatpay` route:

- Verifies the subscription key
- Matches the callback `transactionId` against a `pending` intent and the expected deal
- Ignores duplicates (idempotent via `processed_payments`)
- Atomically marks the deal `Funded`

**The user never needs to babysit the payment** — the system catches the settlement and funds the escrow in the background.

---

## 5. The UX We Shielded From the Bank's Complexity

Bank flows are fragile: OTPs expire, tabs close, network drops. So we made the *experience* resilient even when the bank is slow:

- **Resume-ALAT** — the pending transaction ID and account are persisted in `localStorage` (`alat_txn_<dealId>`, `alat_account_<dealId>`). Reload the page? We restore your OTP step instead of making you start over.
- **Webhook-waiting state** — after you enter your OTP, the deal page polls for funding every 3 seconds (up to 15 tries) and tells you the moment the vault locks.
- **Clear failure paths** — signature rejection, expired OTP, already-funded, already-used reference — every failure gets a human message and a security log.

---

## 6. Why This Is Defensible in Front of a Judge

> "Most hackathon fintech projects stop at 'we called an API.' Ours has an **intent ledger, replay-proof signing, PII hashing, security-event logging, idempotent webhooks, and a resume-able user flow.** We engineered the failure cases, not just the happy path."

That's the pitch. The ALAT integration isn't a feature bolted on — it's a **bank-grade payment channel with the same security posture as our on-chain escrow**, which is exactly the trust story KOVA is selling.

---

## 7. Status & What's Next

- ✅ Full flow implemented end-to-end: init → OTP → validate → webhook → fund
- ✅ Rate limits, security events, intent ledger, idempotency all live
- ⏳ **Blocked only on live credentials**: `ALATPAY_SECRET_KEY`, `ALATPAY_BUSINESS_ID`, and a **public HTTPS callback URL** (needs a deploy)
- 🔜 Next: test against the live ALATPay sandbox/live keys, add account-name resolution for the "Verified" bank UI, then flip the switch

---

## Appendix — Where the Code Lives

| Piece | File |
|---|---|
| API client | `src/lib/alatpay.ts` |
| Init (sendOtp + intent) | `src/app/api/payments/alatpay/init/route.ts` |
| Validate (OTP + fund) | `src/app/api/payments/alatpay/validate/route.ts` |
| Webhook (settlement) | `src/app/api/webhooks/alatpay/route.ts` |
| Rate limits | `src/lib/rate-limit.ts` (alatpay-init / alatpay-validate / alatpay-webhook) |
| Deal-page UX (resume + polling) | `src/app/deal/[id]/page.tsx` |
| Env keys | `ALATPAY_BASE_URL` · `ALATPAY_SECRET_KEY` · `ALATPAY_BUSINESS_ID` · `ALATPAY_CALLBACK_URL` |