#!/usr/bin/env node
/**
 * E2E Smoke Test — SafeTrade API surface
 *
 * Exercises the public API contract against a RUNNING server (dev or preview):
 *   1. Health check
 *   2. Public deal listing / categories
 *   3. Rate limiting responds (429 path is tolerated, not asserted)
 *   4. Admin endpoints correctly reject unauthenticated requests (401/403)
 *   5. Webhooks reject bad signatures (401)
 *   6. Cron endpoints reject missing/invalid secrets (401)
 *
 * Usage:
 *   npm run dev            # in one terminal
 *   BASE_URL=http://localhost:3000 node tests/e2e-smoke.mjs
 *
 * Exit code 0 = all checks passed. Any failure exits non-zero (CI-friendly).
 */

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const CRON_SECRET = process.env.CRON_SECRET; // optional — enables cron auth test

let passed = 0;
let failed = 0;

function check(name, condition, detail = '') {
  if (condition) {
    passed++;
    console.log(`  ✅ ${name}`);
  } else {
    failed++;
    console.error(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function req(method, path, { headers = {}, body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { /* body may be empty */ }
  return { status: res.status, json };
}

async function main() {
  console.log(`\n🧪 SafeTrade E2E smoke test → ${BASE}\n`);

  // ── 1. Health ────────────────────────────────────────────────────────
  console.log('Health:');
  try {
    const r = await fetch(`${BASE}/api/health`);
    check('GET /api/health reachable', r.status < 500, `status=${r.status}`);
  } catch (e) {
    check('GET /api/health reachable', false, String(e));
    console.error('\nServer unreachable — is it running? Set BASE_URL and retry.');
    process.exit(2);
  }

  // ── 2. Public read endpoints ─────────────────────────────────────────
  console.log('\nPublic endpoints:');
  const cats = await req('GET', '/api/deals/categories');
  check('GET /api/deals/categories returns 2xx', cats.status >= 200 && cats.status < 300, `status=${cats.status}`);

  const list = await req('GET', '/api/deals/list?limit=1');
  check('GET /api/deals/list returns 2xx or 429', (list.status >= 200 && list.status < 300) || list.status === 429, `status=${list.status}`);

  // ── 3. Auth must fail closed on unauthenticated admin access ─────────
  console.log('\nAdmin auth (must reject):');
  for (const [method, path] of [
    ['POST', '/api/admin/verify-admin'],
    ['GET', '/api/admin/analytics'],
    ['GET', '/api/admin/metrics'],
    ['GET', '/api/admin/disputes'],
    ['POST', '/api/admin/resolve-dispute'],
    ['PUT', '/api/kyc/verify'],
    ['POST', '/api/notifications/send'],
    ['PUT', '/api/profile/gdpr-purge'],
  ]) {
    const r = await req(method, path, { body: {} });
    check(`${method} ${path} → 401/403 without auth`, r.status === 401 || r.status === 403, `status=${r.status}`);
  }

  // Admin endpoints must also reject a garbage header (not crash → 5xx)
  const garbage = await req('GET', '/api/admin/analytics', {
    headers: { 'x-agent-auth': '{not-json' },
  });
  check('Garbage x-agent-auth does not 5xx', garbage.status < 500, `status=${garbage.status}`);

  // Body-binding: valid-format message with wrong binding hash must be rejected
  const ts = Date.now();
  const nonce = `00000000-0000-4000-8000-000000000000.${'ab'.repeat(32)}`;
  const forgedMessage = `ADMIN_ANALYTICS:${ts}:${nonce}`;
  const boundReject = await req('GET', '/api/admin/analytics', {
    headers: {
      'x-agent-auth': JSON.stringify({
        wallet: '0x0000000000000000000000000000000000000001',
        signature: '0x' + 'cd'.repeat(65),
        message: forgedMessage,
      }),
    },
  });
  check('Body-bound nonce mismatch rejected (<500)', boundReject.status === 403 || boundReject.status === 401, `status=${boundReject.status}`);

  // ── 4. Webhook signature enforcement ────────────────────────────────
  console.log('\nWebhook signature enforcement:');
  const psBad = await req('POST', '/api/paystack-webhook', {
    headers: { 'x-paystack-signature': 'deadbeef' },
    body: { event: 'charge.success', data: {} },
  });
  check('Paystack webhook rejects invalid signature (401)', psBad.status === 401, `status=${psBad.status}`);

  const alatBad = await req('POST', '/api/webhooks/alatpay', {
    headers: { 'Ocp-Apim-Subscription-Key': 'wrong-key' },
    body: {},
  });
  check('ALATPay webhook rejects invalid key (401)', alatBad.status === 401, `status=${alatBad.status}`);

  // ── 5. Cron auth ─────────────────────────────────────────────────────
  console.log('\nCron auth:');
  const noSecret = await req('POST', '/api/cron/monitor');
  check('Cron monitor rejects missing secret (401)', noSecret.status === 401, `status=${noSecret.status}`);
  if (CRON_SECRET) {
    const badSecret = await req('POST', '/api/cron/monitor', {
      headers: { authorization: 'Bearer wrong-secret' },
    });
    check('Cron monitor rejects wrong secret (401)', badSecret.status === 401, `status=${badSecret.status}`);
    const good = await fetch(`${BASE}/api/cron/monitor`, {
      method: 'POST',
      headers: { authorization: `Bearer ${CRON_SECRET}` },
    });
    check('Cron monitor accepts correct secret', good.status < 300, `status=${good.status}`);
  } else {
    console.log('  ℹ️  CRON_SECRET not set — skipping positive-path cron test');
  }

  // ── Summary ──────────────────────────────────────────────────────────
  console.log(`\n${failed === 0 ? '✅' : '❌'} Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('Smoke test crashed:', e);
  process.exit(2);
});
