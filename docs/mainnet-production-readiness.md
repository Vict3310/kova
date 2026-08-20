# Mainnet Production Readiness Plan

This checklist is for the SafeTrade launch on Celo mainnet. The goal is to remove testnet assumptions entirely and operate with production keys, live contracts, real funds, and an incident-ready runbook.

## 1. Launch scope
- Confirm the production contract deployment on Celo mainnet and record the final escrow contract address.
- Replace all testnet references in the UI, docs, and environment examples with mainnet-safe defaults.
- Treat every environment variable as production-grade: use live Paystack keys, live RPC access, and real admin wallet controls.

## 2. Environment and secrets
- Copy [.env.example](../.env.example) to .env.local for local development and to Vercel/hosting secrets for deployment.
- Set live values for:
  - NEXT_PUBLIC_PAYSTACK_PUBLIC_KEY
  - PAYSTACK_SECRET_KEY
  - PAYSTACK_WEBHOOK_SECRET
  - SAFETRADE_CONTRACT_ADDRESS
  - AGENT_WALLET_PRIVATE_KEY or secure KMS-backed storage
  - SUPABASE_SERVICE_ROLE_KEY
  - THIRDWEB_SECRET_KEY
  - SENTRY_DSN
- Verify that production secrets are never committed to git and rotate any temporary or test credentials before launch.

## 3. Smart contract and wallet readiness
- Deploy or verify the final SafeTrade escrow contract on Celo mainnet.
- Confirm the contract address and ABI are wired to the app and admin flows.
- Fund the agent wallet with a safe operational buffer for gas and dispute resolution.
- Ensure admin authorization is enforced via the expected wallet or multisig path.

## 4. Fail-safe and operational controls
- Keep fail-safe mode enabled until all core services are fully validated.
- Verify the new fail-safe behavior for arbitration, fund release, and webhook processing before opening the app to real users.
- Confirm that missing or misconfigured secrets cause the service to fail closed rather than attempting risky actions.

## 5. Monitoring and support
- Enable Sentry error capture and alerting.
- Configure health checks and uptime monitoring for the production domain.
- Set up alerting for:
  - webhook verification failures
  - dispute arbitration failures
  - failed on-chain operations
  - unexpected rate limit spikes or auth misuse
- Prepare an incident playbook for paused operations, wallet fund recovery, and rollback steps.

## 6. Go-live gate
Before opening the app to real users, complete the following:
1. Production environment variables validated.
2. Contract address confirmed on mainnet.
3. Admin wallet or multisig access validated.
4. Paystack webhook registered and verified.
5. Fail-safe mode tested end to end.
6. Smoke test the full deal lifecycle: create, fund, release, refund, dispute, and admin resolution.
7. Launch with a limited initial cohort and monitor closely for the first 24 hours.
