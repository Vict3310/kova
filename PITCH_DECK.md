# KOVA — Pitch Deck

> **Tagline:** Escrow protection for peer-to-peer commerce. Trade with complete confidence.
> One-liner: KOVA locks buyer funds in a multi-signature vault until *both* sides confirm — then AI settles disputes in hours, not weeks.

---

## 1. Title

**KOVA**
*Escrow Protection for Peer-to-Peer Commerce*

- High-value P2P trades — protected by cryptographic certainty
- Built on Celo · Pays in CELO, naira (card), and ALAT direct debit
- Hackaholics 7.0 — live MVP, production-hardened architecture

---

## 2. The Problem — P2P trade is broken

Today's social/P2P commerce (WhatsApp sellers, Telegram groups, marketplace DMs) runs on blind trust:

- Buyers pay in advance and the seller vanishes — **no refunds, no recourse**
- Sellers ship goods and never see a naira — **no proof of delivery**
- Disputes drag for **weeks** with no neutral party to arbitrate
- No financial record either side can **verify or recover**

Money is wired directly. Whoever acts first loses.

**Scale:** Social commerce is a multi-billion-dollar market in emerging economies — most of it unregulated, cash-first, and trust-fragile.

---

## 3. The Solution — KOVA replaces hope with a vault

- **Escrow-first flow:** buyer funds a deal, money sits locked in a vault; release happens only when buyer *and* seller confirm
- **Three payment rails:**
  - 🌐 **Celo stablecoin** — funds live on-chain in the escrow contract (non-custodial)
  - 💳 **Naira via card** — Paystack-powered fiat leg
  - 🏦 **ALATPay direct debit** — Wema Bank OTP bank-to-bank
- **AI arbitration** settles disputes in hours, humans stay in the loop
- **Every payment on-chain verified, every refund trackable**

---

## 4. How It Works (the vault flow)

```
Vendor creates a deal  →  shares a safe-link on WhatsApp
Buyer funds the vault   →  money locks (on-chain or fiat)
Item delivered          →  buyer confirms
Funds released          →  minus 1.5% platform fee
```

**If something goes wrong:**

```
Buyer or vendor raises dispute
→ AI arbitrator reviews evidence (link, notes, timeline)
→ Verdict proposed → 30-minute human-veto window
→ Funds paid to winner / refunded to buyer automatically
```

---

## 5. Product — what's live today

- **Vault dashboard** — create deals, share safe-links, live CELO/₦ pricing, withdraw preview, onboarding checklist
- **Marketplace** — search/filter/sort listings, wishlist (saved deals), price ticker
- **Deal page** — sticky status bar, escrow countdown from the on-chain deadline, persisted pay method, resume-ALAT, vendor WhatsApp contact
- **Admin console** — disputes, platform monitoring, analytics; keyboard shortcuts, pause-able live refresh
- **Receipts & refund tracking** — PDF receipts, auto-polling refund status page
- **AI arbitrator** — automates resolution with a human veto window
- **Full UX pass** — dark mode, toasts, skeletons, empty states, reduced-motion support

---

## 6. Technology — production-hardened by default

| Layer | Choice |
|---|---|
| Frontend | Next.js (App Router, Turbopack) + TypeScript + Tailwind |
| Wallets | thirdweb (embedded + external wallets) |
| Escrow | Custom `SafeTradeEscrow.sol` on Celo (0.8.20, AccessControl, ReentrancyGuard, Pausable) |
| Fiat rails | Paystack (cards) · ALATPay/Wema (bank direct debit) |
| Data | Supabase (Postgres + RLS) |
| Security | Signed API routes (nonce + replay protection), rate limiting (Upstash Redis), PII encryption, security-event logs, HSM/KMS plan |
| AI | OpenAI-backed dispute arbitration |
| Ops | Sentry, Docker, Vercel edge |

**Contract highlights:** 1.5% fee (150 bps) · 30-day deal timeout · auto-refund on stall · time-locked AI resolution with veto window · 48h fee-withdrawal delay · nonce replay protection · two-step ownership transfer.

---

## 7. Trust & Safety (the moat)

- **Non-custodial where it matters:** Celo funds live on-chain in a public, auditable contract
- **Granular roles:** buyer / vendor / dispute-resolver / admin with AccessControl
- **Double confirmation** before any release — no single party can move funds
- **Humans-in-the-loop:** every AI verdict has a 30-minute veto window
- **Fail-safe migrations:** every DB change is guarded and reversible
- **Replay-proof signing:** every API call is nonce-stamped, timestamp-limited, and rate-limited

---

## 8. Business Model

- **1.5% platform fee** on every escrow release (150 basis points, on-chain enforced)
- Fee accrues in the contract; withdrawal is time-delayed (48h) for transparency
- Future: pro tiers (advanced dispute SLA, priority arbitration), B2B escrow API for marketplaces

**Unit economics sketch (illustrative):**
- Average deal size (target): ₦150,000
- Platform fee: ₦2,250 per deal
- 1,000 completed deals/month → ₦2.25M monthly revenue

---

## 9. Traction (honest snapshot)

- **Live MVP** — end-to-end flow works: create → fund → release → refund
- **Real admin + agent infrastructure** running on-chain (Celo Alfajores / mainnet-ready)
- **Multiple payment rails already wired**: CELO, Paystack, ALATPay
- **Security-reviewed codebase**: audit docs, fail-safe SQL migrations, rate limiting, PII encryption

> Landing-page counters (volume, users, markets) are **growth targets**, not live metrics — to be replaced with real numbers at launch.

---

## 10. Market & Opportunity

- **Social commerce** in emerging markets is trust-starved and huge — WhatsApp is the primary storefront for millions of sellers
- **Crypto-native buyers** need a fiat-to-on-chain bridge they can actually trust
- **Regulators** increasingly require verifiable, trackable transactions — KOVA's on-chain record is a compliance asset
- **Competitors** are custodial (hold your money) or absent (no arbitration). KOVA is non-custodial + automated arbitration + fiat rails — a combination none offer today.

---

## 11. Roadmap

**Done (v1):** escrow contract, safe-links, all three rails, disputes + AI arbitration, admin console, refunds, receipts, security hardening, full UI/UX pass.

**Next 90 days:**
- Deploy bank/ALATPay live keys + public HTTPS webhook
- Apply production migrations + launch on Celo mainnet
- KYC/AML onboarding tier (documented, KycTracker-ready)
- Real analytics + public price/liquidity transparency
- Mobile app (React Native + same contract)

**Next 12 months:** B2B escrow API, marketplace integrations, multi-chain (Base, Polygon), custody/HSM key management.

---

## 12. Competitive Positioning

| | KOVA | Custodial escrows | Raw P2P (no escrow) |
|---|---|---|---|
| Funds safety | Non-custodial, on-chain vault | Trust-them-with-your-money | No protection |
| Dispute resolution | AI + human veto, hours | Manual, days–weeks | None |
| Fiat rails | Card + bank debit | Card only | Direct transfers |
| Verifiable record | Full on-chain trail | Private ledger | None |
| Fees | 1.5% | 2–5% | "Free" (= risk) |

---

## 13. The Ask

> *(fill in)*

- **Raising:** ₦— / $—
- **Use of funds:** 40% launch + liquidity, 30% engineering, 20% compliance/legal, 10% ops
- **Why now:** social commerce is at an all-time high, Celo is live in emerging markets, and every day of P2P trade without escrow costs real users real money.

---

## 14. Team

> *(fill in — founders, roles, backgrounds, and why you're the right team)*

- **Founder / Full-stack:** — built the entire product, from the Solidity escrow contract to the Next.js app and admin console
- **Advisors:** —

---

## 15. Close

**KOVA — Trade with complete confidence.**

Money locks until both sides confirm. Disputes settle in hours, not weeks. Every naira and every CELO is on the record.

[kova.ng] · Vault live at /dashboard