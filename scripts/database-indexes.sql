-- ============================================================================
-- Database Indexes for SafeTrade/KOVA
-- ============================================================================
-- Performance optimization: Add B-tree, partial, and composite indexes
-- for commonly queried columns and non-SARGable patterns.
--
-- Run with:
--   psql -f scripts/database-indexes.sql
--   Or via Supabase SQL Editor in dashboard
-- ============================================================================

-- ============================================================================
-- 1. DEALS TABLE INDEXES
-- ============================================================================

-- Index on status for filtering deals by status (e.g., 'Pending', 'Funded', 'Released')
-- Supports: WHERE status = 'X' queries common in API routes
CREATE INDEX IF NOT EXISTS idx_deals_status ON deals (status);

-- Composite index for vendor deals lookup (frequent filter: vendor + status)
-- Supports: WHERE vendor_id = ? AND status = 'X'
CREATE INDEX IF NOT EXISTS idx_deals_vendor_status ON deals (vendor_id, status);

-- Index on buyer_wallet for deal ownership lookups
-- Supports: WHERE buyer_wallet = ? (case-insensitive via lower())
CREATE INDEX IF NOT EXISTS idx_deals_buyer_wallet ON deals (LOWER(buyer_wallet));

-- Index on tx_hash for blockchain transaction lookups
CREATE INDEX IF NOT EXISTS idx_deals_tx_hash ON deals (tx_hash) WHERE tx_hash IS NOT NULL;

-- Index on safe_link_id for deal page lookups (already unique from UNIQUE constraint)
-- Note: UNIQUE constraint already provides B-tree index, no additional index needed

-- Index on expires_at for expiring deal cleanup (cron jobs)
CREATE INDEX IF NOT EXISTS idx_deals_expires_at ON deals (expires_at) WHERE expires_at IS NOT NULL;

-- Partial index for active deals (common query pattern)
CREATE INDEX IF NOT EXISTS idx_deals_active ON deals (created_at DESC)
  WHERE status IN ('Pending', 'Funded', 'Disputed');

-- ============================================================================
-- 2. DISPUTES TABLE INDEXES
-- ============================================================================

-- Index on status for dispute filtering
CREATE INDEX IF NOT EXISTS idx_disputes_status ON disputes (status);

-- Index on deal_id for dispute lookup by deal
CREATE INDEX IF NOT EXISTS idx_disputes_deal_id ON disputes (deal_id);

-- Composite index for raised_by + status (admin dashboard queries)
CREATE INDEX IF NOT EXISTS idx_disputes_raised_by_status ON disputes (raised_by, status);

-- Index on created_at for sorting disputes by time
CREATE INDEX IF NOT EXISTS idx_disputes_created_at ON disputes (created_at DESC);

-- ============================================================================
-- 3. PROFILES TABLE INDEXES
-- ============================================================================

-- Wallet address index (already UNIQUE from UNIQUE constraint)
-- Note: UNIQUE constraint already provides B-tree index, no additional index needed

-- Index on role for admin lookups
CREATE INDEX IF NOT EXISTS idx_profiles_role ON profiles (role);

-- Partial index for admin users (frequently queried)
CREATE INDEX IF NOT EXISTS idx_profiles_admins ON profiles (id) WHERE role = 'admin';

-- Index on phone_number (already UNIQUE from UNIQUE constraint)
-- Note: UNIQUE constraint already provides B-tree index

-- ============================================================================
-- 4. TRANSACTION_LOGS TABLE INDEXES
-- ============================================================================

-- Index on deal_id for deal history lookups
CREATE INDEX IF NOT EXISTS idx_transaction_logs_deal_id ON transaction_logs (deal_id);

-- Index on timestamp for chronological queries
CREATE INDEX IF NOT EXISTS idx_transaction_logs_timestamp ON transaction_logs (timestamp DESC);

-- Composite index for deal + timestamp (deal history with sorting)
CREATE INDEX IF NOT EXISTS idx_transaction_logs_deal_timestamp ON transaction_logs (deal_id, timestamp DESC);

-- ============================================================================
-- 5. SHOPS TABLE INDEXES
-- ============================================================================

-- Index on owner_id for vendor shop lookups
CREATE INDEX IF NOT EXISTS idx_shops_owner_id ON shops (owner_id);

-- Index on is_verified for verified shop listings
CREATE INDEX IF NOT EXISTS idx_shops_verified ON shops (is_verified) WHERE is_verified = true;

-- ============================================================================
-- 6. FEEDBACK TABLE INDEXES
-- ============================================================================

-- Index on user_id for user feedback lookups
CREATE INDEX IF NOT EXISTS idx_feedback_user_id ON feedback (user_id);

-- Index on created_at for sorting feedback
CREATE INDEX IF NOT EXISTS idx_feedback_created_at ON feedback (created_at DESC);

-- ============================================================================
-- 7. WEBHOOK_DELIVERIES TABLE INDEXES (if exists)
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_status ON webhook_deliveries (status)
  WHERE status IN ('pending', 'failed');

CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_created_at ON webhook_deliveries (created_at ASC)
  WHERE status IN ('pending', 'failed');

-- ============================================================================
-- 8. KYC_RECORDS TABLE INDEXES (if exists)
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_kyc_records_user_id ON kyc_records (user_id)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_kyc_records_status ON kyc_records (status)
  WHERE status IS NOT NULL;

-- ============================================================================
-- 9. NOTIFICATION_LOG TABLE INDEXES (if exists)
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_notification_log_user_id ON notification_log (user_id)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_notification_log_created_at ON notification_log (created_at DESC);

-- ============================================================================
-- 10. AI_CIRCUIT_BREAKER_CONFIG (if exists)
-- ============================================================================

-- Single-row config table, no indexes needed

-- ============================================================================
-- 11. PROCESSED_PAYMENTS TABLE INDEXES (if exists)
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_processed_payments_reference ON processed_payments (reference)
  WHERE reference IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_processed_payments_created_at ON processed_payments (created_at DESC)
  WHERE created_at IS NOT NULL;

-- ============================================================================
-- VERIFICATION: List all indexes on key tables
-- ============================================================================

-- Run this to verify indexes were created:
-- SELECT schemaname, tablename, indexname, indexdef
-- FROM pg_indexes
-- WHERE tablename IN ('deals', 'disputes', 'profiles', 'transaction_logs', 'shops')
-- ORDER BY tablename, indexname;
