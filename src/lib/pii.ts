/**
 * PII encryption helpers.
 *
 * Uses AES-256-GCM with a 32-byte (64 hex chars) key from PII_ENCRYPTION_KEY.
 * Fails closed: no key, no encryption — callers must surface an error instead
 * of silently storing plaintext.
 */

import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

function getKey(): Buffer {
  const key = process.env.PII_ENCRYPTION_KEY;
  if (!key) {
    throw new Error('PII_ENCRYPTION_KEY is not configured');
  }
  const keyBuf = Buffer.from(key, 'hex');
  if (keyBuf.length !== 32) {
    throw new Error('PII_ENCRYPTION_KEY must be 32 bytes (64 hex characters)');
  }
  return keyBuf;
}

/**
 * Encrypt a string to `hex(iv || authTag || ciphertext)`.
 */
export function encryptPii(plaintext: string): string {
  const keyBuf = getKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyBuf, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, encrypted]).toString('hex');
}

/**
 * Decrypt a value produced by encryptPii.
 */
export function decryptPii(payload: string): string {
  const keyBuf = getKey();
  const buf = Buffer.from(payload, 'hex');
  if (buf.length < 12 + 16 + 1) {
    throw new Error('Encrypted payload is too short');
  }
  const iv = buf.subarray(0, 12);
  const authTag = buf.subarray(12, 28);
  const ciphertext = buf.subarray(28);
  const decipher = createDecipheriv('aes-256-gcm', keyBuf, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}