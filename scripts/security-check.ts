import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as securityModule from '../src/lib/security.ts';

const { constantTimeCompareStrings, parseSignedMessage } = securityModule;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

assert(constantTimeCompareStrings('safetrade', 'safetrade'), 'constantTimeCompareStrings should accept identical values');
assert(!constantTimeCompareStrings('safetrade', 'different'), 'constantTimeCompareStrings should reject mismatches');
assert(parseSignedMessage('{"nonce":"abc","timestamp":1710000000000}')?.nonce === 'abc', 'parseSignedMessage should extract the nonce');
assert(fs.existsSync(path.join(repoRoot, 'migrations', 'security_fixes.sql')), 'Expected replay-protection migration to exist');

console.log('[security-check] Security helper and migration checks passed.');
