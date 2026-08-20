/**
 * Environment Variable Validation
 *
 * Validates all required environment variables at application startup.
 * Called automatically when imported in the server entry point.
 */

// Only run in Node.js/server context
if (typeof window === 'undefined') {
    type EnvCheckConfig = {
        key: string;
        check?: (value: string) => boolean;
        warning?: string;
    };

    type EnvRequiredConfig = {
        check?: (value: string) => boolean;
        warning?: string;
    };

    const requiredEnvVars: Record<string, EnvRequiredConfig> = {
        NEXT_PUBLIC_SUPABASE_URL: {},
        NEXT_PUBLIC_SUPABASE_ANON_KEY: {},
        SUPABASE_SERVICE_ROLE_KEY: {
            check: (v: string) => v !== 'dummy-key-for-build',
            warning: 'SUPABASE_SERVICE_ROLE_KEY is set to the build placeholder — admin DB operations will fail.',
        },
        NEXT_PUBLIC_THIRDWEB_CLIENT_ID: {},
        THIRDWEB_SECRET_KEY: {},
        PAYSTACK_SECRET_KEY: {},
        WEBHOOK_SECRET: {},
        CRON_SECRET: {},
        PII_ENCRYPTION_KEY: {
            check: (v: string) => /^[0-9a-fA-F]{64}$/.test(v),
            warning: 'PII_ENCRYPTION_KEY must be 32 bytes (64 hex characters) — PII encryption will fail closed.',
        },
    };

    // Optional but recommended
    const recommendedEnvVars: EnvCheckConfig[] = [
        {
            key: 'OPENAI_API_KEY',
            check: (v: string) => v.startsWith('sk-'),
            warning: 'OPENAI_API_KEY may be invalid (should start with "sk-"). Required for AI dispute arbitration.',
        },
        { key: 'AGENT_WALLET_PRIVATE_KEY', warning: 'AGENT_WALLET_PRIVATE_KEY not set — AI dispute resolution will fail.' },
        {
            key: 'SAFETRADE_CONTRACT_ADDRESS',
            check: (v: string) => /^0x[a-fA-F0-9]{40}$/.test(v),
            warning: 'SAFETRADE_CONTRACT_ADDRESS is not a valid Ethereum address.',
        },
        { key: 'UPSTASH_REDIS_REST_URL', warning: 'UPSTASH_REDIS_REST_URL not set — rate limiting will fall back to in-memory.' },
        { key: 'UPSTASH_REDIS_REST_TOKEN', warning: 'UPSTASH_REDIS_REST_TOKEN not set — rate limiting will fall back to in-memory.' },
        {
            key: 'RESEND_API_KEY',
            check: (v: string) => v.startsWith('re_'),
            warning: 'RESEND_API_KEY may be invalid (should start with "re_").',
        },
    ];

    console.log('\n═══════════════════════════════════════════════════');
    console.log('  SafeTrade Environment Validation');
    console.log('═══════════════════════════════════════════════════\n');

    let hasErrors = false;
    let hasWarnings = false;

    // Check required env vars
    for (const [key, config] of Object.entries(requiredEnvVars)) {
        const value = process.env[key];
        if (!value) {
            console.error(`  ❌ MISSING: ${key} is not set`);
            hasErrors = true;
            continue;
        }
        if (config.check && !config.check(value)) {
            console.error(`  ❌ INVALID: ${key} failed validation`);
            if (config.warning) console.error(`     ${config.warning}`);
            hasErrors = true;
            continue;
        }
        console.log(`  ✅ ${key} is set`);
    }

    // Check recommended env vars
    for (const config of recommendedEnvVars) {
        const value = process.env[config.key];
        if (!value) {
            console.warn(`  ⚠️  OPTIONAL: ${config.key} is not set`);
            if (config.warning) console.warn(`     ${config.warning}`);
            hasWarnings = true;
            continue;
        }
        if (config.check && !config.check(value)) {
            console.warn(`  ⚠️  WARNING: ${config.key} failed validation`);
            if (config.warning) console.warn(`     ${config.warning}`);
            hasWarnings = true;
            continue;
        }
        console.log(`  ✅ ${config.key} is set`);
    }

    console.log('\n═══════════════════════════════════════════════════\n');

    if (hasErrors) {
        console.error('ERROR: Required environment variables are missing or invalid.');
        console.error('The application may not function correctly.');
    }

    if (process.env.NODE_ENV === 'production' && hasWarnings) {
        console.warn('WARNING: Some optional environment variables are missing in production.');
    }
}