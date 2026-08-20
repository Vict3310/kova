require('ts-node/register/transpile-only');
const assert = require('node:assert/strict');
const securityModule = require('../src/lib/security.ts');
const failSafeModule = require('../src/lib/failsafe.ts');

const { constantTimeCompareStrings, parseSignedMessage } = securityModule;
const { getFailSafeStatus, isFailSafeEnabled } = failSafeModule;

assert.equal(constantTimeCompareStrings('secret', 'secret'), true);
assert.equal(constantTimeCompareStrings('secret', 'other'), false);
assert.deepEqual(parseSignedMessage('{"nonce":"abc123","timestamp":1710000000000}'), {
  nonce: 'abc123',
  timestamp: 1710000000000,
});
assert.equal(parseSignedMessage('not json'), null);

const originalFailSafe = process.env.SAFETRADE_FAIL_SAFE_MODE;
const originalOpenAi = process.env.OPENAI_API_KEY;
try {
  delete process.env.SAFETRADE_FAIL_SAFE_MODE;
  delete process.env.OPENAI_API_KEY;
  const disabled = getFailSafeStatus();
  assert.equal(disabled.enabled, true);
  assert.equal(isFailSafeEnabled('arbitrate'), true);
  assert.ok(disabled.reasons.some((r) => r.startsWith('OPENAI_API_KEY is not configured')));

  process.env.SAFETRADE_FAIL_SAFE_MODE = 'true';
  const forced = getFailSafeStatus();
  assert.equal(forced.enabled, true);
  assert.equal(isFailSafeEnabled('webhook'), true);
} finally {
  if (originalFailSafe === undefined) {
    delete process.env.SAFETRADE_FAIL_SAFE_MODE;
  } else {
    process.env.SAFETRADE_FAIL_SAFE_MODE = originalFailSafe;
  }

  if (originalOpenAi === undefined) {
    delete process.env.OPENAI_API_KEY;
  } else {
    process.env.OPENAI_API_KEY = originalOpenAi;
  }
}

console.log('[security-test] helper checks passed.');
