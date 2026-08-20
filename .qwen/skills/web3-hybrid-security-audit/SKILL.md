---
name: web3-hybrid-security-audit
description: Systematic security audit methodology for hybrid Web2/Web3 applications (smart contracts + traditional web stack)
source: auto-skill
extracted_at: '2026-05-27T21:31:18.164Z'
---

# Web3 Hybrid Application Security Audit

## When to use
- When asked to perform a security audit on a project that combines blockchain smart contracts with a traditional web stack (API routes, database, frontend).
- When the user mentions "security audit", "pen test", "FBI-grade review", "production readiness check".

## Audit methodology

### Phase 1: Inventory
1. Read `package.json` to identify all dependencies, frameworks, and payment/crypto integrations.
2. Map the directory structure: smart contracts, API routes, frontend pages, lib/utilities, database schemas.
3. Identify all integration points between Web2 and Web3 layers (e.g., webhook handlers, on-chain ↔ off-chain status sync).

### Phase 2: Smart Contract Audit
For each Solidity/Vyper contract:
- **Access control:** Who can call each function? Is `onlyOwner` properly set up?
- **Reentrancy:** Are all functions with external calls marked `nonReentrant`? Check every path that sends ETH/tokens.
- **State transitions:** Do enum states match actual usage? Are there dead states or missing transitions?
- **Fee logic:** Is fee calculation correct? Can it be manipulated? Is there asymmetric fee behavior?
- **Deadline/timeout:** Can funds be locked forever? Is there an expiry mechanism?
- **Input validation:** Are `require`/custom errors used on all external parameters?
- **Event emissions:** Are all state changes logged with proper indexed events?

### Phase 3: Database/Schema Audit
For SQL schemas (Supabase, Prisma, raw SQL):
- **Row Level Security (RLS):** Does every table have RLS enabled? Are policies correct for SELECT/INSERT/UPDATE/DELETE?
- **RPC/Function auth:** Do database functions verify the caller's identity and relationship to the data?
- **Triggers:** Are integrity triggers correct? Do they cover all sensitive fields?
- **Policy circularity:** Does any policy reference the same table it protects?
- **Missing policies:** Are there tables with only SELECT policies but no INSERT policies (relying on service_role by accident)?
- **Data type mismatches:** Do column names/types match what the application code reads/writes?

### Phase 4: API Route Audit
For every API endpoint:
- **Authentication:** Is every route protected? Who can call it?
- **Authorization:** Does the route verify the caller owns the resource they're acting on?
- **Signature verification:** If using wallet signatures, is the message format constrained server-side (not client-controlled)? Is there a nonce?
- **Rate limiting:** Is there any rate limiting on the route?
- **Input validation:** Are all parameters validated (type, range, format)?
- **Idempotency:** For webhooks/payment handlers, is replay protection implemented?
- **Webhook verification:** Is the signature checked BEFORE processing? Is there a verification loop to the payment provider?

### Phase 5: Frontend Audit
- **XSS:** Are user-controlled values rendered directly? Any `dangerouslySetInnerHTML`? URLs rendered as `href`?
- **CSRF:** Are state-changing operations protected?
- **Data exposure:** Does Realtime/WebSocket broadcast sensitive data to all connected clients?
- **Wallet comparison:** Are wallet addresses consistently lowercased for comparison?
- **Client-side state bypass:** Can the client directly update database state without server verification?
- **localStorage/sessionStorage:** Is `clear()` used (wipes everything) or targeted key deletion?

### Phase 6: Wallet/Crypto Flow Audit
- **Private key storage:** Are private keys in env vars? Should they be in HSM/KMS?
- **Agent/service wallets:** Do they have limited funds? Are they separate from admin/owner wallets?
- **Signature replay:** Can a signature be reused across different contexts?
- **Race conditions:** Between on-chain transactions and off-chain status updates, which is the source of truth?
- **Unimplemented flows:** Does a UI flow claim to do something (withdrawal, payout) but has no actual implementation?

### Phase 7: Serverless Infrastructure Audit
- **Environment variables:** Is there a `.env.example`? Are all required keys documented?
- **CSP headers:** Does Content-Security-Policy allow `'unsafe-eval'` or `'unsafe-inline'`? Document WHY and plan for removal.
- **Security headers:** HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy?
- **Rate limiting architecture:** In-memory counters don't work in serverless — must use Redis-backed (@upstash/ratelimit) or Edge Middleware with distributed state.
- **SSR protection:** URL validation without DNS resolution is vulnerable to DNS rebinding attacks.
- **Error tracking:** No Sentry/LogRocket = production bugs go unnoticed until user reports.
- **Private key management:** Never store private keys in env vars for production — use AWS KMS / HashiCorp Vault / HSM.
- **Dependency risks:** `--legacy-peer-deps`, outdated packages, known CVEs?
- **StrictMode:** Is `reactStrictMode` disabled? Why?
- **Immutable audit logs:** Admin actions should have tamper-proof trails (WORM storage or blockchain anchoring).
- **PII retention policies:** Encrypted data should have automated deletion after purpose fulfilled (GDPR compliance).

## Key patterns in hybrid Web2/Web3 apps
- The biggest risk is usually the **bridge between on-chain and off-chain state** — which layer is authoritative?
- Webhooks that update database state must be the single source of truth for payment confirmation.
- AI agent endpoints that can execute on-chain transactions are high-value targets — they MUST have strong authentication.
- Database RPC functions are often overlooked — they bypass RLS and can be called by any authenticated user if granted.
- Serverless architectures require distributed infrastructure — in-memory rate limiters, caches, counters don't work across edge instances.

## Concrete vulnerabilities found in SafeTrade/KOVA audits

### Critical Serverless Infrastructure Issues (2026-05-28 Audit)

1. **In-memory rate limiter ineffective in serverless environment** (`src/lib/rate-limit.ts`)
   - Map-based sliding window counter doesn't persist across Vercel edge instances
   - Attackers bypass limits by hitting multiple edge locations simultaneously
   - **Impact:** DDoS/bot attacks completely bypass rate limiting
   - **Fix:** Replace with @upstash/ratelimit + Redis backend, or Vercel Edge Middleware with distributed counters

2. **Hardcoded admin wallet single point of failure** (`src/app/api/admin/verify-admin/route.ts`)
   - Single `ADMIN_WALLET` env var serves as sole authorization gate for platform control
   - If compromised → total platform compromise
   - **Fix:** Implement multi-sig wallet (Gnosis Safe), secondary verification (email), periodic key rotation

3. **Private key stored in plaintext env vars** (`src/lib/agent-wallet.ts`)
   - Agent wallet private key used for autonomous contract execution stored directly in environment variables
   - No HSM/KMS integration
   - **Impact:** Key theft = ability to drain escrow contracts autonomously
   - **Fix:** Use AWS KMS / HashiCorp Vault / HSM; if env vars necessary, use limited-funds wallet with withdrawal limits/time-locks

4. **'unsafe-eval' enabled in CSP** (`next.config.ts`)
   - CSP allows `'unsafe-eval'` due to thirdweb dependency
   - Enables XSS injection attacks if any input reflection exists anywhere
   - **Impact:** XSS vulnerability exploitability
   - **Fix:** Start with CSP Report-Only mode, add SRI hashes for third-party scripts, monitor and plan removal when dependencies support strict CSP

### High Priority Application Layer Vulnerabilities (2026-05-28)

5. **Insufficient SSRF protection** (`src/app/api/agents/arbitrate/route.ts`)
   - `isValidEvidenceUrl()` blocks common patterns but lacks DNS resolution check
   - Attacker uses domain resolving to internal IP at fetch time (DNS rebinding attack)
   - **Impact:** Server-side request forgery to internal metadata services
   - **Fix:** Add DNS resolution verification before fetching (use SSRF-safe fetch library)

6. **Missing input sanitization for AI prompts**
   - JSON payload fields like `itemSpec`, `disputeClaim` passed directly to AI models without sanitization
   - Enables prompt injection attacks leading to false verdicts
   - **Impact:** AI model manipulation, incorrect dispute resolutions
   - **Fix:** Implement input length limits, strip control characters/Unicode escapes, add content filtering layer

7. **No error tracking / monitoring**
   - No Sentry, LogRocket, or similar configured
   - Production bugs go unnoticed until users report them
   - **Impact:** Unknown uptime, untracked security incidents
   - **Fix:** Integrate Sentry with source maps, set up alerting for critical errors

### Legacy Patterns (from 2026-05-27 audit)

8. **Unauthenticated AI agent endpoint** (`/api/agents/arbitrate`) — anyone could call endpoint executing `resolveDispute` on Celo smart contract. Fix: wallet signature + ADMIN_WALLET check + timestamp nonce in `x-agent-auth` header.

9. **SQL RPC functions without auth guards** (`raise_dispute_atomic`, `update_deal_status_atomic`) — any authenticated Supabase user could freeze any funded deal. Fix: add `SECURITY DEFINER` + verify `auth.uid()` is deal party inside function body.

10. **supabaseAdmin fallback to anon client** — missing `SUPABASE_SERVICE_ROLE_KEY` caused silent fallback to RLS-enforced anon client. Fix: throw error instead of silently degrading.

11. **Client-side Paystack status update** — `onSuccess` callback directly set `status: 'Funded'` in Supabase, bypassing webhook verification. Fix: only register `buyer_wallet` client-side; let webhook be single source of truth.

12. **Signature message format not constrained server-side** (`/api/deals/release`) — client sent arbitrary message string, server just verified "did this wallet sign this?" with no format check. Fix: enforce `RELEASE:${dealId}:${nonce}` format server-side; embed timestamp in nonce for expiry.

13. **Agent private key type-cast** — `privateKey as \`0x${string}\`` suppressed TypeScript validation. Fix: validate key is 64 hex chars before casting.

14. **SSRF via evidenceUrl in AI agent** — any `http` URL passed to OpenAI vision, allowing internal network probing. Fix: validate `https://` only + block private IP ranges.

15. **No escrow timeout** — funds could be locked forever if buyer never release. Fix: add `deadline` field + `refundAfterTimeout` function (30-day default).

16. **localStorage.clear() on logout** — wiped all localStorage including third-party data. Fix: `localStorage.removeItem('wallet')` for targeted deletion.

17. **Missing transaction_logs INSERT policy** — only SELECT for admins existed, inserts relied on service_role bypass. Fix: add explicit INSERT policy for admins and deal parties.

18. **evidence_url regex allowed javascript: and http:** — changed to `^https://` only to block XSS vectors.

19. **reactStrictMode: false** — disabled due to thirdweb wallet double-render issue. Document reason in next.config.ts so future developers don't blindly re-enable.

20. **Missing .env.example** — no template for required env vars, causing misconfigurations. Fix: create `.env.example` with ALL required keys documented.

### Medium/Low Severity Issues (2026-05-28)

21. **Role escalation risk** — Profile `role` field stored as plain text TEXT. If RLS bug exists, role manipulation possible. Fix: Consider storing roles in separate table with stricter access controls.

22. **Missing CSRF protection on forms** — Feedback form lacks CSRF token validation. Fix: Add CSRF token validation.

23. **No PII data retention policy** — Encrypted bank details have no automated deletion after deal completion. GDPR/privacy compliance risk. Fix: Implement automated data retention policies, add purge_scheduled column to profiles table.

24. **Admin actions lack immutable audit log** — Admin actions logged but no tamper-proof trail. If admin compromised, logs can be altered. Fix: Implement immutable audit log (WORM storage or blockchain anchoring).

25. **No client-side rate limiting** — Malicious clients can spam browser operations before reaching API. Fix: Implement exponential backoff on client side.

26. **Missing sitemap.xml + robots.txt** — SEO infrastructure not implemented. Fix: Generate sitemap.xml, deploy custom robots.txt blocking sensitive routes.
Structure findings as:
```
### [SEVERITY] — Short title
Description of the vulnerability with code reference.
**Impact:** What an attacker can do.
**Fix:** Specific remediation.
```

Severity levels: CRITICAL, HIGH, MEDIUM, LOW.

## Key patterns in hybrid Web2/Web3 apps
- The biggest risk is usually the **bridge between on-chain and off-chain state** — which layer is authoritative?
- Webhooks that update database state must be the single source of truth for payment confirmation.
- AI agent endpoints that can execute on-chain transactions are high-value targets — they MUST have strong authentication.
- Database RPC functions are often overlooked — they bypass RLS and can be called by any authenticated user if granted.

## Concrete vulnerabilities found in SafeTrade/KOVA audit (2026-05-27)

These real findings illustrate the patterns above — refer to them as examples when auditing similar projects:

1. **Unauthenticated AI agent endpoint** (`/api/agents/arbitrate`) — anyone could call an endpoint that executes `resolveDispute` on the Celo smart contract, moving real funds. Fix: wallet signature + ADMIN_WALLET check + timestamp nonce in `x-agent-auth` header.

2. **SQL RPC functions without auth guards** (`raise_dispute_atomic`, `update_deal_status_atomic`) — any authenticated Supabase user could freeze any funded deal or change any deal's status. Fix: add `SECURITY DEFINER` + verify `auth.uid()` is a party to the deal inside the function body.

3. **supabaseAdmin fallback to anon client** — when `SUPABASE_SERVICE_ROLE_KEY` was missing, the code silently fell back to the RLS-enforced anon client, causing unpredictable behavior. Fix: throw an error instead of silently degrading.

4. **Client-side Paystack status update** — the `onSuccess` callback directly set `status: 'Funded'` in Supabase, bypassing the webhook's verification loop. Fix: only register `buyer_wallet` client-side; let the webhook be the single source of truth for status transitions.

5. **Signature message format not constrained server-side** (`/api/deals/release`) — the client sent any arbitrary message string, and the server just verified "did this wallet sign this message?" with no format check. Fix: enforce `RELEASE:${dealId}:${nonce}` format server-side; embed timestamp in nonce for expiry.

6. **Agent private key type-cast** — `privateKey as \`0x${string}\`` suppressed TypeScript validation. Fix: validate the key is 64 hex chars before casting.

7. **SSRF via evidenceUrl in AI agent** — any `http` URL was passed to OpenAI vision, allowing internal network probing. Fix: validate `https://` only + block private IP ranges (127.x, 10.x, 192.168.x, 169.254.x, 172.16.x).

8. **No escrow timeout** — funds could be locked forever in the smart contract if buyer never releases. Fix: add `deadline` field + `refundAfterTimeout` function (30-day default).

9. **localStorage.clear() on logout** — wiped all localStorage including third-party data. Fix: `localStorage.removeItem('wallet')` for targeted deletion.

10. **Missing transaction_logs INSERT policy** — only SELECT for admins existed, inserts relied on service_role bypass. Fix: add explicit INSERT policy for admins and deal parties.

11. **evidence_url regex allowed javascript: and http:** — changed to `^https://` only to block XSS vectors.

12. **CSP `unsafe-eval` + `unsafe-inline`** — required by thirdweb/Paystack but should be documented. Fix: add comment explaining why and plan to remove when thirdweb supports strict CSP.

13. **reactStrictMode: false** — disabled due to thirdweb wallet double-render issue. Fix: document the reason in next.config.ts so future developers don't blindly re-enable.

14. **Missing .env.example** — developers had no template for required env vars, leading to misconfigurations. Fix: create `.env.example` with all required keys documented.

## Fix implementation patterns

When actually implementing fixes from a hybrid Web2/Web3 audit, follow these patterns:

### Multi-provider AI fallback (for AI-powered dispute arbitration)
- Create a provider registry (`ai-providers.ts`) mapping model aliases to `{ provider, model, apiKeyEnvVar, baseURL }` configs.
- Implement a `getModelPriority()` function that reads `AI_PROVIDER_PRIORITY` env var as a comma-separated fallback chain.
- Each provider call should be wrapped in try/catch — fall through to the next provider on quota exhaustion or API errors.
- Providers: OpenAI (native SDK), Anthropic (OpenAI SDK compat with custom `baseURL`), DeepSeek (OpenAI compat), Gemini (REST API, not OpenAI-compatible).
- Log the actual `model` and `provider` used in audit trail, not just a hardcoded string.

### Rate limiting for API routes
- Create a `rate-limit.ts` module with in-memory sliding window counters per IP.
- Use `x-forwarded-for` or `x-real-ip` header to identify clients.
- Pre-configure limits per route type: strict for sensitive ops (arbitrate: 5/min), moderate for auth (release: 10/min), high for webhooks (100/min).
- Return HTTP 429 with `resetTime` when exceeded.
- Note: in-memory limits don't persist across serverless cold starts — for production, use Vercel Edge Middleware + @upstash/ratelimit or Redis.

#### SSRF-safe URL validation
- Block dangerous URI schemes explicitly (`data:`, `javascript:`, `blob:`).
- Protocol must be exactly `https:` — reject `http:`, `ftp:`, `file:`.
- Hostname must be non-empty and contain at least one dot (no bare hostnames).
- Block string patterns associated with internal services (`internal`, `metadata`, `localhost`).
- Block private and reserved IP ranges (IPv4): 127.x, 10.x, 192.168.x, 169.254.x, 0.0.0.0, 172.16.x-31.x.
- Block IPv6 loopback and private ranges (::1, fc00:, fe80:).
- **Critical gap:** This alone is insufficient for production — add DNS resolution check before fetching to catch DNS rebinding attacks where a domain resolves to a private IP at fetch time.

### Serverless Rate Limiting Architecture
- In-memory Map-based counters don't work in serverless environments (Vercel, Cloudflare Workers) — each edge instance has isolated memory.
- Production requirement: Use @upstash/ratelimit with Redis backend, or Vercel Edge Middleware with distributed counters.
- Pattern: `x-forwarded-for` or `x-real-ip` header for client identification, sliding window algorithm, HTTP 429 response with `resetTime` header.
- Different limits per endpoint type: strict (arbitrate: 5/min), moderate (release: 10/min), high (webhooks: 100/min).

### Admin auth header pattern
- For API routes requiring admin auth, use a custom header (`x-agent-auth`) containing a JSON object with `{ wallet, signature, message }`.
- Enforce message format: `KOVA_AGENT_ARBITRATE:${timestamp}:${nonce}` with 5-minute expiry.
- Verify: wallet matches ADMIN_WALLET env var → signature is valid → timestamp is fresh → nonce format is correct.
- **Critical enhancement:** Single admin wallet is single point of failure — implement multi-sig (Gnosis Safe) for production.

### Nonce-based release signature pattern
- Client generates nonce: `${Date.now()}${crypto.randomUUID().slice(0, 8)}`.
- Message format: `RELEASE:${dealId}:${nonce}` (server validates this exact format).
- Server checks timestamp embedded in nonce is within 5 minutes.
- This prevents signature replay across different contexts (e.g., reusing an account-wipe signature for fund release).

### Private Key Management Patterns
- **Avoid:** Storing private keys directly in environment variables.
- **Production:** Use AWS KMS, HashiCorp Vault, or hardware security modules (HSM).
- **If env vars are necessary:** Use separate wallets with limited funds, implement withdrawal limits and time-locks, rotate keys periodically.
- **Validation:** Don't suppress TypeScript errors with type casts (`privateKey as \`0x${string}\``) — validate key format (64 hex chars) before any crypto operations.

### Environment variable management
- Always create `.env.example` with ALL required keys documented before deployment.
- Separate `NEXT_PUBLIC_` vars (client-accessible) from server-only secrets.
- For sensitive operations involving private keys, consider using HSM/KMS rather than env vars.
- Validate presence of all required secrets at startup — throw error if missing rather than falling back to insecure defaults.

### Error Tracking Integration
- **Requirement:** Sentry, LogRocket, or equivalent MUST be configured before production deployment.
- Enable source maps for stack trace clarity.
- Set up alerting for critical errors (payment failures, authentication failures, contract execution errors).
- Without monitoring, you won't know about production bugs until users report them.

### CSP Hardening Strategy
- `'unsafe-eval'` and `'unsafe-inline'` enable XSS attacks but may be required by third-party libraries (thirdweb, Paystack).
- Strategy: Start with Content-Security-Policy Report-Only mode to detect violations without blocking legitimate traffic.
- Add Subresource Integrity (SRI) hashes for third-party scripts where possible.
- Document WHY unsafe directives are needed and set a timeline to remove them when dependencies support strict CSP.

### Sed/CLI text replacement pitfalls
- Never use `sed` to replace code containing template literals (`${...}`), JSX, or single quotes inside single-quoted sed expressions — it will break syntax.
- If `sed` replaces an `if` statement with a comment but leaves the closing `}` brace, the result is invalid JS/TS.
- Prefer Python scripts or the `edit` tool for code modifications involving complex syntax.
