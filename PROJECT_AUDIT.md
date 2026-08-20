# SafeTrade (KOVA) — Full Project Audit

> Generated: 2026-07-24
> Scope: Auth flow, infrastructure, code quality, security

---

## 🔴 Critical (Fix Before Production)

### 1. Paystack Keys Are Placeholders
**File:** `.env.local`
```
NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY=pk_live_REPLACE_WITH_LIVE_KEY
PAYSTACK_SECRET_KEY=sk_live_REPLACE_WITH_LIVE_KEY
```
**Impact:** Deposit functionality completely broken. No fiat payments will process.
**Fix:** Replace with actual Paystack live keys from your dashboard.

### 2. Admin Wallet Empty
**File:** `.env.local`
```
ADMIN_WALLET=
```
**Impact:** No admin can resolve disputes or withdraw protocol fees.
**Fix:** Set to your admin wallet address (e.g., `0x...`).

### 3. Contract Address Placeholder
**File:** `.env.local`
```
SAFETRADE_CONTRACT_ADDRESS=REPLACE_WITH_CELO_MAINNET_CONTRACT_ADDRESS
```
**Impact:** On-chain deal creation (fund/resolve) will fail. The `handleSecureFunds` and `handleReleaseFunds` functions call `getContract` with this address.
**Fix:** Deploy the SafeVault contract to Celo and set the address.

### 4. `NEXT_PUBLIC_APP_URL` Is Placeholder
**File:** `.env.local`
```
NEXT_PUBLIC_APP_URL=https://REPLACE_WITH_YOUR_DOMAIN
```
**Impact:** Any URL-based logic (redirects, webhooks, OpenGraph) uses wrong domain.
**Fix:** Set to your actual domain.

---

## 🟠 High Priority

### 5. Cron Endpoints Reference Non-Existent Files
**File:** `vercel.json` (line 3-8)
```json
{
  "path": "/api/cron/reconcile",
  "path": "/api/cron/resolve-disputes"
}
```
**Impact:** These cron jobs never execute. Reconciliation and dispute resolution run manually or not at all.
**Fix:** Create `/api/cron/reconcile/route.ts` and `/api/cron/resolve-disputes/route.ts`, or remove entries from `vercel.json`.

### 6. Thirdweb Auth Uses `auth.createToken` Without Middleware
**Impact:** The `/api/onboarding` route uses `verifySignature` directly but doesn't use the `createAuth` middleware pattern from thirdweb. This means:
- No automatic JWT token generation
- Every authenticated request requires manual signature verification
- Harder to scale server-side auth

**Fix:** Use `@thirdweb-dev/auth` middleware for cleaner auth.

### 7. Supabase Service Role Key Exposed in Build Output
**File:** `src/lib/supabase.ts` + `.env.local`
```
SUPABASE_SERVICE_ROLE_KEY=eyJhbGciOiJIUzI1NiIs...
```
**Impact:** The service role key bypasses RLS. If this leaks (e.g., pushed to GitHub, exposed in build logs), an attacker can read/write ALL data.
**Fix:** Never commit `.env.local`. Ensure it's in `.gitignore`. Never expose in client bundles.

### 8. No Rate Limiting on Wallet Connection / Sign-in
**File:** `src/components/WalletConnect.tsx`
**Impact:** An attacker can flood the wallet connect endpoint or trigger signature requests to exhaust user gas (if they sign malicious messages).
**Fix:** Add rate limiting to any endpoint that processes signatures.

---

## 🟡 Medium Priority

### 9. Landing Page Not SSR-Friendly for Auth
**File:** `src/app/page.tsx`
**Impact:** `useActiveAccount()` is a client-side hook. On initial page load (SSR), the landing page renders "Launch Dashboard" for everyone. The client-side state then flips to "Go to Vault" after hydration — causing a visual flash.
**Fix:** Add a `useEffect` + `isMounted` check to defer rendering the CTA until after hydration.

### 10. Wallet Disconnect Doesn't Clear Supabase Channel
**File:** `src/app/dashboard/page.tsx`
**Impact:** When user disconnects, the Supabase channel subscription remains active, consuming resources.
**Fix:** Clean up subscriptions on disconnect or add a `useEffect` that cleans up when `account` becomes null.

### 11. Deal Creation Has Only Client-Side Cooldown
**File:** `src/app/dashboard/page.tsx`
```js
const [cooldown, setCooldown] = useState(false);
// ...
if (cooldown) return showToast("Please wait 30 seconds between link creations.", "error");
```
**Impact:** A user can bypass this by refreshing the page or using browser dev tools. Multiple deals can be created in quick succession, potentially flooding the database.
**Fix:** Add server-side rate limiting in the `/api/deals/create` route.

### 12. `handleWithdraw` Doesn't Verify Bank Details Exist
**File:** `src/app/dashboard/page.tsx`
```js
if (!userBank || !userAccount) return showToast("Please configure your bank details in Settings first.", "error");
```
**Impact:** This check exists but there's no validation that the bank details are actually valid. A user can set `userBank = "test"` and `userAccount = "test"` and the withdrawal will "succeed" on the frontend but never actually process.
**Fix:** Add proper bank validation or integrate with a real payment processor for withdrawals.

### 13. `usePaystackPayment` Not Wrapped in Try-Catch
**File:** `src/app/dashboard/page.tsx`
**Impact:** If Paystack's callback throws an error (network, invalid reference), it may crash the component.
**Fix:** Wrap `initializePayment` call in try-catch.

### 14. No Error Boundary
**Impact:** If any component throws during render, the entire app crashes with a blank white screen.
**Fix:** Add React Error Boundary in `layout.tsx`:
```tsx
import { ErrorBoundary } from 'next/dist/client/components/error-boundary';
// or custom error boundary component
```

### 15. Supabase RLS Policies Not Configured for New Tables
**Impact:** If new tables are added to Supabase without RLS policies, all data is publicly accessible (or inaccessible). This is a common source of data leaks or access denials.
**Fix:** Run RLS policy setup script or use Supabase Dashboard to add policies.

---

## 🟢 Low Priority / Cleanup

### 16. Test Scripts in Repository Root
**Files:**
- `check-balance.js`
- `test-contract.js`
- `test-rpc.js`
- `test-schema.js`
- `test-update-profile.js`
- `test-verify.js`

**Impact:** Clutters the repo. These are development artifacts that shouldn't ship.
**Fix:** Move to a `scratch/` directory (which already exists) or add to `.gitignore`.

### 17. `.next/` Not Fully Ignored in Some Configs
**Impact:** Build artifacts could end up in deployment.
**Fix:** Ensure `.next/` is in `.gitignore`.

### 18. No CSP Headers Beyond Script Whitelist
**File:** `next.config.ts`
**Impact:** Cloudflare CSP blocks `beacon.min.js` (from QuikDB's CDN), causing the CSP warning. This is likely QuikDB injecting its own CSP header.
**Fix:** Either configure QuikDB to not inject CSP or update the script-src whitelist.

### 19. No Analytics / Tracking
**Impact:** No visibility into user behavior, conversion funnel, or error tracking (Sentry is configured but needs proper setup).
**Fix:** Set up Sentry DSN, add Google Analytics or Plausible.

### 20. No Accessibility Audit
**Impact:** 
- No ARIA labels on interactive elements
- Color contrast may fail WCAG AA for some text
- Keyboard navigation not tested
**Fix:** Run axe-core or Lighthouse accessibility audit.

### 21. No Mobile Safari PWA Support
**Impact:** iOS users can't add to home screen properly (the `beforeinstallprompt` event isn't supported on iOS).
**Fix:** Add Apple-specific meta tags:
```html
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
<link rel="apple-touch-icon" href="/icon-192.png" />
```

### 22. Tour Component Uses Hardcoded Target IDs
**File:** `src/components/Tour.tsx`
```js
const steps = [
  { target: "new-link-btn", ... },
  { target: "vault-stats", ... },
  { target: "ledger-section", ... }
];
```
**Impact:** If these DOM IDs change or are removed, the tour silently fails (graceful degradation is in place, but the user gets a broken tour experience).
**Fix:** Add integration tests for tour targets.

### 23. No Loading Skeletons for Deal Detail Page
**File:** `src/app/deal/[id]/page.tsx`
**Impact:** The deal detail page shows a spinner but no skeleton UI, which looks jarring during slow network.
**Fix:** Add skeleton loaders matching the card layout.

---

## 📋 Summary

| Severity | Count |
|----------|-------|
| 🔴 Critical | 4 |
| 🟠 High | 4 |
| 🟡 Medium | 7 |
| 🟢 Low | 8 |
| **Total** | **23** |

### Must Fix Before Next Deployment
1. ✅ **Auth flow fixed** — navbar now shows wallet identity, landing page shows "Go to Vault", onboarding modal has skip button + loading state
2. ✅ **Error handling added** — all Supabase calls wrapped in try/catch/finally
3. ⬜ Replace Paystack keys
4. ⬜ Set ADMIN_WALLET
5. ⬜ Set SAFETRADE_CONTRACT_ADDRESS
6. ⬜ Fix vercel.json cron entries
7. ⬜ Ensure `.env.local` is not committed

---

## 🔒 Security Notes

- **`.env.local` contains secrets** — never commit to git (it's in `.gitignore` locally, but verify)
- **Supabase anon key is public** — this is expected for RLS-based auth, but ensure RLS policies are tight
- **Agent wallet private key in `.env.local`** — rotate if this file has ever been pushed
- **Thirdweb secret key in `.env.local`** — rotate if compromised
