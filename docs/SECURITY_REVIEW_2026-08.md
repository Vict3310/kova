# Security Review & Fixes — August 2026

## Applied fixes

### High severity
1. **Body-bound admin signatures** — All admin endpoints (`analytics`, `metrics`,
   `disputes`, `resolve-dispute`, `kyc/verify`, `notifications/send`) now require
   nonces of the form `${random}.${sha256(METHOD:path:query:body)}`, cryptographically
   binding every signature to one exact request. A captured header can no longer be
   replayed against any other endpoint or payload.
   - Server: `src/lib/admin-auth.ts` (`verifyAdminAuth`)
   - Client: `src/lib/admin-signing.ts` (`buildAgentAuthHeader`)
2. **Nonce replay protection** added to `kyc/verify` and `notifications/send`
   (previously signed only over a timestamp).
3. **GDPR purge** moved from GET to **PUT**; message format aligned to
   `GDPR_PURGE:${timestamp}:${nonce}` with nonce consumption.

### Medium severity
4. **Trusted IP extraction** — shared `getClientIp()` (`src/lib/request.ts`)
   prefers the proxy-set `x-real-ip` over spoofable `x-forwarded-for`; applied to
   all API routes.
5. **Webhook idempotency race closed** — `UNIQUE(reference)` constraint on
   `processed_payments` (migration `security_hardening_v5_webhook_idempotency.sql`);
   duplicate inserts handled as concurrency, not errors.
6. **Dockerfile secrets removed** — `NEXT_PUBLIC_*` values now passed as build args,
   never baked into image layers.
7. **CSP hardened** — `'unsafe-inline'` removed from production `script-src`.
8. **Error-code oracle removed** on `/api/admin/verify-admin` (uniform 403).
9. **Rate limiter LRU cap** (10k entries) prevents unbounded memory growth from
   header-rotation floods.
10. **Per-wallet rate limits** added after signature verification on payouts,
    evidence upload, dispute resolution, KYC verification.
11. **Overpayment alerting** in Paystack webhook (logged + `paystack_overpayment`
    security event).

### Hardening
12. **Agent wallet key policy is fail-closed in production**: plaintext env keys are
    rejected unless `ALLOW_PLAINTEXT_AGENT_KEY=true` is explicitly set.
13. **KMS envelope encryption shipped** (`src/lib/kms-agent-key.ts`): set
    `AGENT_WALLET_KMS_ENABLED=true` + `AGENT_WALLET_KMS_CIPHERTEXT_BLOB` (base64
    KMS-encrypted key). The plaintext key never touches env vars and is decrypted
    per-operation, held only in memory. Requires optional `@aws-sdk/client-kms`.
14. **Chain ↔ DB reconciliation** added to the cron monitor: reads on-chain deal
    status via `getDeal()` for recently-updated deals and raises a critical
    `chain_db_divergence` security event + alert on any mismatch with the DB.
15. **Multi-channel alerting**: monitor alerts go to email (`ADMIN_ALERT_EMAIL`)
    and optionally Telegram (`ADMIN_ALERT_TELEGRAM_CHAT_ID`) via the new
    `security.alert` template.
16. **CI dependency audit** (`npm audit --audit-level=high`) added to
    `.github/workflows/security.yml`.
17. **E2E smoke suite** (`tests/e2e-smoke.mjs`, run with `npm run test:e2e`
    against a running server): verifies public endpoints, that every admin route
    rejects unauthenticated/garbage/forged-binding requests, webhook signature
    enforcement, and cron secret auth.

## Required operator actions
- Run migration: `migrations/security_hardening_v5_webhook_idempotency.sql`
- Docker builds now need `--build-arg NEXT_PUBLIC_...` for all five public vars.
- Set `ADMIN_ALERT_EMAIL` (and optionally `ADMIN_ALERT_TELEGRAM_CHAT_ID`) to receive monitor alerts.
- Rotate credentials previously baked into Docker images (Paystack test key,
  Supabase anon key).
- Verify production CSP does not break thirdweb/Paystack widgets.
- Run the E2E smoke suite against a running dev/preview server:
  `BASE_URL=http://localhost:3000 npm run test:e2e`

## Known remaining items
- Real on-chain event indexer (cron now reconciles chain vs DB, but still polls).
- Smart-contract independent audit before moving real user funds.
- Load testing and a backup/restore drill.

