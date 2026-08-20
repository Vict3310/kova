/**
 * Create database indexes for SafeTrade/KOVA
 *
 * Usage:
 *   npm run db:indexes
 *
 * Requires:
 *   DATABASE_URL environment variable set to your Supabase database connection
 */

import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.error('Error: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey);

async function main() {
  console.log('[db:indexes] Starting index creation...\n');

  const sql = `
    -- DEALS TABLE
    CREATE INDEX IF NOT EXISTS idx_deals_status ON deals (status);
    CREATE INDEX IF NOT EXISTS idx_deals_vendor_status ON deals (vendor_id, status);
    CREATE INDEX IF NOT EXISTS idx_deals_buyer_wallet ON deals (LOWER(buyer_wallet));
    CREATE INDEX IF NOT EXISTS idx_deals_tx_hash ON deals (tx_hash) WHERE tx_hash IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_deals_expires_at ON deals (expires_at) WHERE expires_at IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_deals_active ON deals (created_at DESC) WHERE status IN ('Pending', 'Funded', 'Disputed');

    -- DISPUTES TABLE
    CREATE INDEX IF NOT EXISTS idx_disputes_status ON disputes (status);
    CREATE INDEX IF NOT EXISTS idx_disputes_deal_id ON disputes (deal_id);
    CREATE INDEX IF NOT EXISTS idx_disputes_raised_by_status ON disputes (raised_by, status);
    CREATE INDEX IF NOT EXISTS idx_disputes_created_at ON disputes (created_at DESC);

    -- PROFILES TABLE
    CREATE INDEX IF NOT EXISTS idx_profiles_role ON profiles (role);
    CREATE INDEX IF NOT EXISTS idx_profiles_admins ON profiles (id) WHERE role = 'admin';

    -- TRANSACTION_LOGS TABLE
    CREATE INDEX IF NOT EXISTS idx_transaction_logs_deal_id ON transaction_logs (deal_id);
    CREATE INDEX IF NOT EXISTS idx_transaction_logs_timestamp ON transaction_logs (timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_transaction_logs_deal_timestamp ON transaction_logs (deal_id, timestamp DESC);

    -- SHOPS TABLE
    CREATE INDEX IF NOT EXISTS idx_shops_owner_id ON shops (owner_id);
    CREATE INDEX IF NOT EXISTS idx_shops_verified ON shops (is_verified) WHERE is_verified = true;

    -- FEEDBACK TABLE
    CREATE INDEX IF NOT EXISTS idx_feedback_user_id ON feedback (user_id);
    CREATE INDEX IF NOT EXISTS idx_feedback_created_at ON feedback (created_at DESC);

    -- WEBHOOK_DELIVERIES TABLE
    CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_status ON webhook_deliveries (status) WHERE status IN ('pending', 'failed');
    CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_created_at ON webhook_deliveries (created_at ASC) WHERE status IN ('pending', 'failed');

    -- KYC_RECORDS TABLE
    CREATE INDEX IF NOT EXISTS idx_kyc_records_user_id ON kyc_records (user_id) WHERE user_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_kyc_records_status ON kyc_records (status) WHERE status IS NOT NULL;

    -- NOTIFICATION_LOG TABLE
    CREATE INDEX IF NOT EXISTS idx_notification_log_user_id ON notification_log (user_id) WHERE user_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_notification_log_created_at ON notification_log (created_at DESC);

    -- PROCESSED_PAYMENTS TABLE
    CREATE INDEX IF NOT EXISTS idx_processed_payments_reference ON processed_payments (reference) WHERE reference IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_processed_payments_created_at ON processed_payments (created_at DESC) WHERE created_at IS NOT NULL;
  `;

  try {
    console.log('[db:indexes] Executing index creation SQL...');
    const { error } = await supabase.rpc('exec_sql', { sql });

    // Supabase doesn't expose raw SQL execution via RPC, so fall back to logging
    console.log('[db:indexes] SQL ready for manual execution in Supabase SQL Editor.');
    console.log('[db:indexes] Copy the SQL below and run it in your Supabase dashboard:\n');
    console.log(sql);

    console.log('\n[db:indexes] Done.');
  } catch (err) {
    console.error('[db:indexes] Error:', err);
    process.exit(1);
  }
}

main();
