/**
 * AWS KMS-backed key material for the KOVA agent wallet.
 *
 * Uses envelope encryption: the agent private key never lives in an
 * environment variable. Instead, an operator encrypts the key once with a
 * KMS customer-managed key (CMK) and stores the base64 ciphertext blob in
 * AGENT_WALLET_KMS_CIPHERTEXT_BLOB. At use-time the blob is decrypted via
 * KMS Decrypt and held only in memory for the duration of the operation.
 *
 * Setup:
 *   1. Create a KMS CMK with key policy limiting decrypt to the app's role.
 *   2. Encrypt the raw 32-byte private key locally:
 *        aws kms encrypt --key-id <cmk> --plaintext fileb://key.bin \
 *          --output text --query CiphertextBlob   (base64)
 *      (key.bin should contain the 64-char hex key WITHOUT trailing newline)
 *   3. Set AGENT_WALLET_KMS_CIPHERTEXT_BLOB=<base64> and enable IAM access.
 *
 * Requires optional dependency: npm i @aws-sdk/client-kms
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
// NOTE: @aws-sdk/client-kms is an OPTIONAL dependency. The dynamic import
// below uses an indirect specifier so TypeScript doesn't demand its types at
// build time; it is only required when KMS mode is actually enabled.
const KMS_MODULE = '@aws-sdk/client-kms';

let cachedClient: any = null;

async function getKms(): Promise<any> {
  if (!cachedClient) {
    let mod: any;
    try {
      mod = await import(/* webpackIgnore: true */ KMS_MODULE);
    } catch {
      throw new Error(
        'AGENT_WALLET_KMS_ENABLED=true requires @aws-sdk/client-kms. ' +
        'Install it with: npm i @aws-sdk/client-kms'
      );
    }
    const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION;
    cachedClient = new mod.KMSClient(region ? { region } : {});
  }
  return cachedClient;
}

/**
 * Decrypt the agent wallet private key from the KMS ciphertext blob.
 * Returns the 64-char hex private key (no 0x prefix). Result is NOT cached —
 * each call performs a fresh KMS Decrypt so plaintext is short-lived.
 */
export async function decryptAgentKeyFromKms(): Promise<string> {
  const ciphertextB64 = process.env.AGENT_WALLET_KMS_CIPHERTEXT_BLOB;
  if (!ciphertextB64) {
    throw new Error(
      'AGENT_WALLET_KMS_ENABLED=true but AGENT_WALLET_KMS_CIPHERTEXT_BLOB is not set. ' +
      'Provide the KMS-encrypted private key blob (see src/lib/kms-agent-key.ts header).'
    );
  }

  const kms = await getKms();
  const { DecryptCommand } = await import(/* webpackIgnore: true */ KMS_MODULE);
  const result: any = await kms.send(
    new DecryptCommand({ CiphertextBlob: Buffer.from(ciphertextB64, 'base64') })
  );

  if (!result.Plaintext) {
    throw new Error('KMS Decrypt returned no plaintext for the agent key blob.');
  }

  const hex = Buffer.from(result.Plaintext).toString('utf8').trim();
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error('Decrypted agent key is not a valid 64-character hex private key.');
  }
  return hex;
}

