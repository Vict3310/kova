import assert from 'node:assert/strict';
import * as securityModule from '../src/lib/security.ts';

const { constantTimeCompareStrings, parseSignedMessage } = securityModule;

assert.equal(constantTimeCompareStrings('secret', 'secret'), true);
assert.equal(constantTimeCompareStrings('secret', 'other'), false);
assert.deepEqual(parseSignedMessage('{"nonce":"abc123","timestamp":1710000000000}'), {
  nonce: 'abc123',
  timestamp: 1710000000000,
});
assert.equal(parseSignedMessage('not json'), null);
console.log('[security-test] helper checks passed.');
