# HSM/KMS Key Management for KOVA (SafeTrade)

## Overview
For production deployment of KOVA, sensitive keys like the agent wallet private key and thirdweb secret key should be stored in a Hardware Security Module (HSM) or Key Management System (KMS) rather than environment variables.

## Recommended Solutions

### AWS KMS (Key Management Service)
For AWS deployments, use AWS KMS to store sensitive keys:

1. Create KMS keys for each sensitive value:
   - Agent wallet private key
   - Thirdweb secret key
   - PII encryption key

2. Encrypt the values:
```bash
aws kms encrypt --key-id alias/kova-agent-key --plaintext "0x1234..."
```

3. Store encrypted values as environment variables:
```
ENCRYPTED_AGENT_WALLET_KEY=encrypted_base64_encoded_value
ENCRYPTED_THIRDWEB_SECRET_KEY=encrypted_base64_encoded_value
```

4. Decrypt at runtime in your application:
```typescript
import { KMS } from 'aws-sdk';

const kms = new KMS();

async function decryptValue(encryptedValue: string): Promise<string> {
  const response = await kms.decrypt({
    CiphertextBlob: Buffer.from(encryptedValue, 'base64')
  }).promise();
  
  return response.Plaintext?.toString() || '';
}
```

### Cloudflare Workers KV (Alternative)
For Vercel deployments with Cloudflare:
1. Store encrypted keys in Workers KV
2. Use Cloudflare's native encryption features
3. Access via API with proper authentication

### GCP Cloud KMS (Alternative)
Similar to AWS KMS but for GCP deployments.

## Architecture Considerations

### Agent Wallet Key
The agent wallet private key (used in `src/lib/agent-wallet.ts`) is critical:
- Used to execute on-chain dispute resolutions
- Requires gas funds for transaction fees
- Should have withdrawal limits and time-locks

### Thirdweb Secret Key
Used for smart contract interactions:
- Must be kept secret to prevent unauthorized contract calls
- Consider rotating regularly

### PII Encryption Key
Used for encrypting sensitive user data in the database:
- Critical for GDPR compliance
- Loss of this key means permanent data loss
- Consider backup and recovery procedures

## Security Best Practices

1. **Principle of Least Privilege**
   - Each key should have minimal required permissions
   - Agent key should only be able to call specific contract functions

2. **Key Rotation**
   - Plan for regular key rotation procedures
   - Maintain backward compatibility for encrypted data

3. **Monitoring & Alerting**
   - Log all key access attempts
   - Alert on unusual access patterns
   - Monitor for potential breaches

4. **Backup & Recovery**
   - Secure backup procedures for encryption keys
   - Disaster recovery plan
   - Regular testing of backup restoration

## Implementation Steps

1. Set up KMS in your cloud provider
2. Encrypt all sensitive values
3. Update application code to decrypt values at runtime
4. Update deployment scripts to use KMS
5. Test failover and backup procedures

## Additional Resources
- AWS KMS Developer Guide: https://docs.aws.amazon.com/kms/latest/developerguide/overview.html
- Cloudflare Workers KV: https://developers.cloudflare.com/workers/runtime-apis/kv/
- GCP Cloud KMS: https://cloud.google.com/kms/docs