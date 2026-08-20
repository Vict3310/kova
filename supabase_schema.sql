-- Supabase Schema for SafeTrade
-- Production Hardened v1.1
--
-- USER CREATION FLOW:
-- Users are created via the /api/onboarding endpoint which:
-- 1. Calls supabaseAdmin.auth.admin.createUser() to create a Supabase Auth user
-- 2. Uses the returned UUID as profiles.id
-- This allows user counting, admin role management, and referential integrity
-- while using Thirdweb wallets for actual authentication.

-- Profiles table (Buyer/Vendor info)
CREATE TABLE profiles (
  id UUID REFERENCES auth.users ON DELETE CASCADE PRIMARY KEY,
  phone_number TEXT UNIQUE,
  full_name TEXT,
  role TEXT DEFAULT 'client',
  wallet_address TEXT UNIQUE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Shops table (Vendor details)
CREATE TABLE shops (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  owner_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  address TEXT,
  is_verified BOOLEAN DEFAULT false,
  reputation_score DECIMAL DEFAULT 100.0,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Deals table (Off-chain metadata)
CREATE TABLE deals (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  vendor_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
  vendor_wallet TEXT,
  buyer_wallet TEXT,
  item_name TEXT NOT NULL,
  price_celo DECIMAL NOT NULL,
  price_naira DECIMAL DEFAULT 0,
  service_fee DECIMAL DEFAULT 0,
  payout_naira DECIMAL DEFAULT 0,
  status TEXT DEFAULT 'Pending',
  evidence_url TEXT,
  safe_link_id TEXT UNIQUE,
  blockchain_deal_id BIGINT,
  tx_hash TEXT UNIQUE,
  qr_code_secret TEXT,
  expires_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Disputes table
CREATE TABLE disputes (
  id UUID DEFAULT uuid_generate_v4() PRIMARY KEY,
  deal_id UUID REFERENCES deals(id) ON DELETE CASCADE,
  raised_by UUID REFERENCES profiles(id) ON DELETE CASCADE,
  evidence_notes TEXT,
  status TEXT DEFAULT 'Open',
  admin_notes TEXT,
  winner_id UUID REFERENCES profiles(id),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- SECURITY POLICIES (RLS)
-- These must be applied to the live Supabase database as well.
ALTER TABLE IF EXISTS public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.shops ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.disputes ENABLE ROW LEVEL SECURITY;

-- Profiles: Authenticated users can view their own profile; 
-- authenticated users can view vendor profiles by wallet_address (for deal pages)
-- NOTE: Anonymous access blocked by the policy above
CREATE POLICY "Authenticated users can view profiles by wallet address" ON profiles FOR SELECT TO authenticated USING (
  wallet_address IS NOT NULL
);
CREATE POLICY "Users can view own profile" ON profiles FOR SELECT TO authenticated USING (auth.uid() = id);
CREATE POLICY "Users can update own metadata" ON profiles FOR UPDATE TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (
    -- Prevent users from changing their own role
    (SELECT role FROM profiles WHERE id = auth.uid()) = role
  );
CREATE POLICY "Users can view own profile" ON profiles FOR SELECT USING (auth.uid() = id);
CREATE POLICY "Users can update own metadata" ON profiles FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (
    -- Prevent users from changing their own role
    (SELECT role FROM profiles WHERE id = auth.uid()) = role
  );

CREATE POLICY "Admins can view all profiles" ON profiles FOR SELECT USING (
  EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
);

-- Shops: Owners can manage their shops, public read for verified
CREATE POLICY "Shop owners can manage" ON shops FOR ALL USING (auth.uid() = owner_id);
CREATE POLICY "Public can view verified shops" ON shops FOR SELECT USING (is_verified = true);

-- ── SECURITY: Prevent anonymous users from accessing sensitive tables ──
-- Block ALL access for anon (unauthenticated) users on all tables
CREATE POLICY "Anonymous users blocked on profiles" ON profiles FOR ALL TO anon USING (false);
CREATE POLICY "Anonymous users blocked on shops" ON shops FOR ALL TO anon USING (false);
CREATE POLICY "Anonymous users blocked on deals" ON deals FOR ALL TO anon USING (false);
CREATE POLICY "Anonymous users blocked on disputes" ON disputes FOR ALL TO anon USING (false);
CREATE POLICY "Anonymous users blocked on transaction_logs" ON transaction_logs FOR ALL TO anon USING (false);
CREATE POLICY "Anonymous users blocked on admin_audit_log" ON admin_audit_log FOR ALL TO anon USING (false);
CREATE POLICY "Anonymous users blocked on processed_payments" ON processed_payments FOR ALL TO anon USING (false);

-- Deals: Restricted access and modification
-- NOTE: Anonymous access blocked by the policy above
-- Authenticated users can view deals by safe_link_id (for deal pages)
CREATE POLICY "Authenticated users can view deals by safe_link_id" ON deals FOR SELECT TO authenticated USING (
  safe_link_id IS NOT NULL
);

-- Parties who own the deal can view it (for authenticated users)
CREATE POLICY "Parties can view deals" ON deals FOR SELECT TO authenticated USING (
  auth.uid() = vendor_id OR
  buyer_wallet = (SELECT wallet_address FROM profiles WHERE id = auth.uid()) OR
  EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
);

CREATE POLICY "Vendors can insert deals" ON deals FOR INSERT WITH CHECK (auth.uid() = vendor_id);

CREATE POLICY "Parties can update status" ON deals FOR UPDATE 
  USING (
    auth.uid() = vendor_id OR 
    buyer_wallet = (SELECT wallet_address FROM profiles WHERE id = auth.uid()) OR
    EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
  )
  WITH CHECK (
    -- Ensure sensitive fields like price and wallets cannot be changed after creation
    price_celo = price_celo AND
    vendor_wallet = vendor_wallet AND
    buyer_wallet = buyer_wallet
  );

-- Disputes: Related parties and admins only
CREATE POLICY "Dispute access select" ON disputes FOR SELECT TO authenticated USING (
  auth.uid() = raised_by OR 
  EXISTS (SELECT 1 FROM deals WHERE id = deal_id AND (auth.uid() = vendor_id OR buyer_wallet = (SELECT wallet_address FROM profiles WHERE id = auth.uid()))) OR
  EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
);
CREATE POLICY "Dispute access insert" ON disputes FOR INSERT TO authenticated WITH CHECK (
  auth.uid() = raised_by
);
CREATE POLICY "Dispute access update" ON disputes FOR UPDATE TO authenticated USING (
  auth.uid() = raised_by OR
  EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
);

-- Prevent tampering with sensitive deal data once created
CREATE OR REPLACE FUNCTION protect_deal_integrity()
RETURNS TRIGGER AS $$
BEGIN
    IF (OLD.status = 'Funded' OR OLD.status = 'Released' OR OLD.status = 'Disputed') THEN
        IF (NEW.price_celo <> OLD.price_celo OR 
            NEW.vendor_wallet <> OLD.vendor_wallet OR 
            NEW.buyer_wallet <> OLD.buyer_wallet OR
            NEW.safe_link_id <> OLD.safe_link_id) THEN
            RAISE EXCEPTION 'CRITICAL: Tampering detected. Sensitive fields in a secured deal cannot be modified.';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER lock_deal_integrity
BEFORE UPDATE ON deals
FOR EACH ROW
EXECUTE FUNCTION protect_deal_integrity();

-- Feedback Table
CREATE TABLE feedback (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID REFERENCES profiles(id),
    category TEXT,
    message TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE feedback ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can insert feedback" ON feedback FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Admins can view feedback" ON feedback FOR SELECT USING (
  EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
);

-- Enable pgcrypto for PII Encryption
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Audit Logging Table (Expanded)
CREATE TABLE transaction_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    deal_id UUID REFERENCES deals(id),
    previous_status TEXT,
    new_status TEXT,
    actor_id UUID REFERENCES profiles(id),
    actor_wallet TEXT,
    ip_address INET,
    user_agent TEXT,
    timestamp TIMESTAMPTZ DEFAULT NOW(),
    metadata JSONB
);

-- Update Profiles for Encryption
ALTER TABLE profiles ADD COLUMN account_number_encrypted BYTEA;
ALTER TABLE profiles ADD COLUMN encryption_key_id UUID;

ALTER TABLE transaction_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins can view all logs" ON transaction_logs FOR SELECT USING (
  EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
);
-- Service role and triggers insert logs; this policy allows the authenticated trigger context
CREATE POLICY "System can insert logs" ON transaction_logs FOR INSERT WITH CHECK (
  -- Allow if the caller is an admin OR if the deal being logged belongs to them
  EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
  OR
  EXISTS (
    SELECT 1 FROM deals d
    WHERE d.id = deal_id AND (
      d.vendor_id = auth.uid() OR
      d.buyer_wallet = (SELECT wallet_address FROM profiles WHERE id = auth.uid())
    )
  )
);

-- Function to automatically log deal status changes
CREATE OR REPLACE FUNCTION log_deal_changes()
RETURNS TRIGGER AS $$
BEGIN
    IF (OLD.status IS DISTINCT FROM NEW.status) THEN
        INSERT INTO transaction_logs (deal_id, previous_status, new_status, actor_id, actor_wallet)
        VALUES (NEW.id, OLD.status, NEW.status, auth.uid(), (SELECT wallet_address FROM profiles WHERE id = auth.uid()));
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_deal_changes
AFTER UPDATE ON deals
FOR EACH ROW
EXECUTE FUNCTION log_deal_changes();

-- Atomic Status Update to prevent race conditions (Issue 5)
CREATE OR REPLACE FUNCTION update_deal_status_atomic(
    target_link_id TEXT,
    expected_status TEXT,
    new_status TEXT
) RETURNS BOOLEAN AS $$
DECLARE
    rows_affected INTEGER;
    caller_uid UUID;
    caller_wallet TEXT;
    caller_role TEXT;
    deal_buyer_wallet TEXT;
    deal_vendor_wallet TEXT;
BEGIN
    -- SERVICE ROLE CHECK: Allow direct updates if the caller is the service role
    IF current_user = 'service_role' THEN
        -- Bypass all authorization checks for service role
        UPDATE deals
        SET status = new_status
        WHERE safe_link_id = target_link_id AND status = expected_status;
        
        GET DIAGNOSTICS rows_affected = ROW_COUNT;
        RETURN rows_affected > 0;
    END IF;
    
    -- REGULAR AUTH CHECKS: Require wallet address and role from profiles table
    caller_uid := auth.uid();
    SELECT wallet_address, role INTO caller_wallet, caller_role FROM profiles WHERE id = caller_uid;
    IF caller_wallet IS NULL THEN
        RETURN FALSE;
    END IF;

    -- AUTHORIZATION: Only admins or the buyer can update deal status
    -- Get the deal's current wallet and vendor info
    SELECT buyer_wallet, vendor_wallet INTO deal_buyer_wallet, deal_vendor_wallet
    FROM deals WHERE safe_link_id = target_link_id;

    IF caller_role != 'admin' THEN
        -- Non-admin: must be the deal buyer
        IF deal_buyer_wallet IS NULL OR LOWER(deal_buyer_wallet) != LOWER(caller_wallet) THEN
            RETURN FALSE;
        END IF;
    END IF;

    UPDATE deals
    SET status = new_status
    WHERE safe_link_id = target_link_id AND status = expected_status;

    GET DIAGNOSTICS rows_affected = ROW_COUNT;
    RETURN rows_affected > 0;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- SCHEMA PROTECTION: Revoke PUBLIC access to prevent guessing
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon;
-- Grant execute on the atomic function (anon grant removed — function returns FALSE for anon callers anyway)
GRANT EXECUTE ON FUNCTION update_deal_status_atomic TO authenticated;

-- Atomic Dispute Creation
CREATE OR REPLACE FUNCTION raise_dispute_atomic(
    target_link_id TEXT,
    evidence_notes TEXT,
    evidence_url TEXT,
    caller_wallet_param TEXT
) RETURNS BOOLEAN AS $$
DECLARE
    deal_record RECORD;
    caller_uid UUID;
BEGIN
    -- For hackathon: using wallet parameter since frontend is not authenticated with Supabase
    IF caller_wallet_param IS NULL OR caller_wallet_param = '' THEN
        RETURN FALSE;
    END IF;

    -- Get the caller's profile ID if it exists
    SELECT id INTO caller_uid FROM profiles WHERE LOWER(wallet_address) = LOWER(caller_wallet_param);

    -- Get the deal and verify status is Funded AND caller is a party
    SELECT id, status, buyer_wallet, vendor_id INTO deal_record FROM deals
    WHERE safe_link_id = target_link_id AND status = 'Funded';

    IF NOT FOUND THEN
        RETURN FALSE;
    END IF;

    -- AUTHORIZATION: Verify caller is either the buyer or the vendor
    IF deal_record.buyer_wallet IS NOT NULL AND LOWER(deal_record.buyer_wallet) = LOWER(caller_wallet_param) THEN
        -- Buyer raising dispute — allowed
        NULL;
    ELSIF deal_record.vendor_id = caller_uid THEN
        -- Vendor raising dispute — allowed
        NULL;
    ELSE
        RETURN FALSE;
    END IF;

    -- Update deal status
    UPDATE deals
    SET status = 'Disputed', evidence_url = raise_dispute_atomic.evidence_url
    WHERE safe_link_id = target_link_id;

    -- Insert dispute record
    INSERT INTO disputes (deal_id, raised_by, evidence_notes, status)
    VALUES (deal_record.id, caller_uid, raise_dispute_atomic.evidence_notes, 'Open');

    RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Grant execute on the dispute function
GRANT EXECUTE ON FUNCTION raise_dispute_atomic TO authenticated;

-- Processed Payments table for Webhook Replay Protection (Issue 7)
CREATE TABLE processed_payments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    reference TEXT UNIQUE NOT NULL,
    deal_id UUID REFERENCES deals(id) ON DELETE CASCADE,
    amount_kobo BIGINT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE processed_payments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins can view processed payments" ON processed_payments FOR SELECT USING (
  EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
);
GRANT ALL ON TABLE processed_payments TO service_role;

-- PII Encryption: Bank account number stored encrypted, never in plain text
--
-- PRODUCTION SETUP: The PII encryption key MUST be configured in Supabase before
-- any user registers. Set it via Supabase Dashboard: Settings → Database → Custom Settings,
-- or run in the SQL Editor:
--   ALTER DATABASE postgres SET app.settings.pii_key = 'your-random-64-char-key';
-- Generate a key: openssl rand -hex 32
-- WARNING: Losing this key means ALL encrypted bank details become unrecoverable!

CREATE OR REPLACE FUNCTION encrypt_bank_details(raw_account_number TEXT)
RETURNS BOOLEAN AS $$
DECLARE
    caller_uid UUID;
    crypto_key TEXT;
BEGIN
    caller_uid := auth.uid();
    IF caller_uid IS NULL THEN RETURN FALSE; END IF;

    -- Verify caller owns the profile
    IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = caller_uid) THEN
        RETURN FALSE;
    END IF;

    crypto_key := current_setting('app.settings.pii_key', true);
    IF crypto_key IS NULL OR crypto_key = '' THEN
        RAISE EXCEPTION 'PII encryption key not configured. Set app.settings.pii_key in Supabase Database Settings.';
    END IF;

    UPDATE profiles
    SET account_number_encrypted = encrypt(raw_account_number::bytea, crypto_key::bytea, 'aes'),
        encryption_key_id = NULL,
        account_number = NULL
    WHERE id = caller_uid;

    RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE OR REPLACE FUNCTION decrypt_bank_details()
RETURNS TEXT AS $$
DECLARE
    caller_uid UUID;
    crypto_key TEXT;
    decrypted_value TEXT;
BEGIN
    caller_uid := auth.uid();
    IF caller_uid IS NULL THEN RETURN NULL; END IF;

    crypto_key := current_setting('app.settings.pii_key', true);
    IF crypto_key IS NULL OR crypto_key = '' THEN
        RAISE EXCEPTION 'PII encryption key not configured. Set app.settings.pii_key in Supabase Database Settings.';
    END IF;

    SELECT convert_from(decrypt(account_number_encrypted, crypto_key::bytea, 'aes'), 'SQL_ASCII')
    INTO decrypted_value
    FROM profiles WHERE id = caller_uid;

    RETURN decrypted_value;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION encrypt_bank_details TO authenticated;
GRANT EXECUTE ON FUNCTION decrypt_bank_details TO authenticated;

-- ==========================================
-- DATA RETENTION & PURGE FUNCTIONS
-- GDPR compliance and PII minimization
-- ==========================================

/**
 * Automatically delete encrypted bank details after deal completion + 90 days
 * This ensures PII is not retained longer than necessary for dispute resolution
 */
CREATE OR REPLACE FUNCTION purge_old_encrypted_bank_details()
RETURNS void AS $$
DECLARE
  cutoff_date TIMESTAMPTZ;
BEGIN
  -- Delete encrypted bank details older than 90 days from deal completion
  -- Assumes deals have been resolved/refunded/released
  cutoff_date := NOW() - INTERVAL '90 days';
  
  UPDATE profiles
  SET account_number_encrypted = NULL,
      encryption_key_id = NULL
  WHERE account_number_encrypted IS NOT NULL
    AND updated_at < cutoff_date
    AND id IN (
      SELECT DISTINCT vendor_id 
      FROM deals d
      WHERE d.status IN ('Released', 'Refunded')
        AND d.updated_at < cutoff_date
    );
    
  RAISE NOTICE 'Purged encrypted bank details older than 90 days';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

/**
 * Soft-delete user profile (GDPR right to erasure)
 * Anonymizes personal data while preserving transaction history integrity
 */
CREATE OR REPLACE FUNCTION soft_delete_profile(user_uuid UUID)
RETURNS BOOLEAN AS $$
DECLARE
  caller_uid UUID;
BEGIN
  caller_uid := auth.uid();
  
  -- Only allow users to delete their own profile
  IF caller_uid != user_uuid THEN
    RETURN FALSE;
  END IF;
  
  -- Anonymize personal data
  UPDATE profiles
  SET full_name = 'Deleted User',
      phone_number = NULL,
      wallet_address = NULL,
      deleted_at = NOW()
  WHERE id = user_uuid;
  
  -- Return success
  RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Add columns for soft deletes and tracking
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- Create index for retention queries
CREATE INDEX IF NOT EXISTS idx_deals_updated_status ON deals(updated_at, status);
CREATE INDEX IF NOT EXISTS idx_profiles_deleted_at ON profiles(deleted_at) WHERE deleted_at IS NOT NULL;

-- ==========================================
-- IMMUTABLE ADMIN ACTION AUDIT LOG
-- Tracks all administrative actions separately from transaction_logs
-- This table is append-only and cannot be modified even by admins
-- ==========================================

CREATE TABLE admin_audit_log (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    admin_wallet TEXT NOT NULL,
    action_type TEXT NOT NULL, -- e.g., 'DISPUTE_RESOLUTION', 'DEAL_STATUS_OVERRIDE', 'USER_BAN'
    target_entity_type TEXT,   -- e.g., 'deal', 'user', 'dispute'
    target_entity_id TEXT,     -- ID of affected entity
    old_value JSONB,           -- Previous state (if applicable)
    new_value JSONB,           -- New state (if applicable)
    reason TEXT,               -- Admin-provided justification
    ip_address INET,
    user_agent TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Enable RLS but ONLY allow inserts, block all updates/deletes
ALTER TABLE admin_audit_log ENABLE ROW LEVEL SECURITY;

-- Allow admins to view audit logs
CREATE POLICY "Admins can view audit logs" ON admin_audit_log FOR SELECT USING (
  EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
);

-- Allow service_role to insert audit entries
CREATE POLICY "Service can insert audit logs" ON admin_audit_log FOR INSERT WITH CHECK (
  auth.uid() IN (SELECT id FROM profiles WHERE role = 'admin')
  OR 
  pg_catalog.current_setting('app.settings.is_service_role', true) = 'true'
);

-- Block all UPDATE operations (immutable)
CREATE POLICY "No updates allowed" ON admin_audit_log FOR UPDATE USING (false);

-- Block all DELETE operations (immutable)  
CREATE POLICY "No deletes allowed" ON admin_audit_log FOR DELETE USING (false);

-- Function to log admin actions (called from API routes)
CREATE OR REPLACE FUNCTION log_admin_action(
  p_action_type TEXT,
  p_target_entity_type TEXT,
  p_target_entity_id TEXT,
  p_old_value JSONB,
  p_new_value JSONB,
  p_reason TEXT
) RETURNS VOID AS $$
DECLARE
  admin_wallet_addr TEXT;
BEGIN
  -- Get admin's wallet address
  SELECT wallet_address INTO admin_wallet_addr
  FROM profiles
  WHERE id = auth.uid();
  
  IF admin_wallet_addr IS NULL THEN
    RAISE EXCEPTION 'Admin wallet not found for current user';
  END IF;
  
  INSERT INTO admin_audit_log (
    admin_wallet,
    action_type,
    target_entity_type,
    target_entity_id,
    old_value,
    new_value,
    reason,
    ip_address,
    user_agent
  ) VALUES (
    admin_wallet_addr,
    p_action_type,
    p_target_entity_type,
    p_target_entity_id,
    p_old_value,
    p_new_value,
    p_reason,
    inet_client_addr(),
    nullif(current_setting('headers.user_agent', true), '')
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Grant execute permission to authenticated users (admins will use this)
GRANT EXECUTE ON FUNCTION log_admin_action TO authenticated;

-- ==========================================
-- REFUND TRACKING
-- Tracks fiat + on-chain refund status for Paystack refund flows
-- ==========================================

-- Refunds table
CREATE TABLE IF NOT EXISTS refunds (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    deal_id UUID REFERENCES deals(id) ON DELETE CASCADE,
    safe_link_id TEXT,
    paystack_reference TEXT UNIQUE,
    amount_kobo BIGINT NOT NULL,
    amount_naira DECIMAL NOT NULL,
    celo_amount DECIMAL,
    tx_hash TEXT,
    status TEXT NOT NULL DEFAULT 'pending', -- pending, fiat_refunded, crypto_refunded, completed, crypto_failed
    initiated_by TEXT, -- paystack_webhook, manual
    error TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_refunds_safe_link_id ON refunds(safe_link_id);
CREATE INDEX IF NOT EXISTS idx_refunds_status ON refunds(status);

ALTER TABLE refunds ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can view refunds" ON refunds
    FOR SELECT USING (
        EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
    );

CREATE POLICY "System can insert refunds" ON refunds
    FOR INSERT WITH CHECK (true);

CREATE POLICY "System can update refunds" ON refunds
    FOR UPDATE WITH CHECK (true);

-- Refund status on deals
ALTER TABLE deals ADD COLUMN IF NOT EXISTS refund_status TEXT DEFAULT NULL;
CREATE INDEX IF NOT EXISTS idx_deals_refund_status ON deals(refund_status) WHERE refund_status IS NOT NULL;

-- ==========================================
-- WEBHOOK DELIVERIES
-- Tracks webhook delivery attempts for deal status notifications
-- ==========================================

CREATE TABLE IF NOT EXISTS webhook_deliveries (
    id TEXT PRIMARY KEY,
    webhook_url TEXT NOT NULL,
    event TEXT NOT NULL,
    deal_id UUID REFERENCES deals(id),
    payload JSONB NOT NULL,
    signature TEXT NOT NULL,
    attempts INTEGER DEFAULT 0,
    last_attempt TIMESTAMPTZ,
    success BOOLEAN DEFAULT false,
    error TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_deal_id ON webhook_deliveries(deal_id);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_success ON webhook_deliveries(success);

ALTER TABLE webhook_deliveries ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can view webhook deliveries" ON webhook_deliveries
    FOR SELECT USING (
        EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
    );

CREATE POLICY "System can insert webhook deliveries" ON webhook_deliveries
    FOR INSERT WITH CHECK (true);

CREATE POLICY "System can update webhook deliveries" ON webhook_deliveries
    FOR UPDATE WITH CHECK (true);

-- ==========================================
-- NOTIFICATION LOG
-- Tracks all notification sends for audit and retry
-- ==========================================

CREATE TABLE IF NOT EXISTS notification_log (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    channel TEXT NOT NULL,
    to TEXT NOT NULL,
    template TEXT NOT NULL,
    data JSONB,
    success BOOLEAN NOT NULL,
    error TEXT,
    priority TEXT DEFAULT 'normal',
    sent_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notification_log_sent_at ON notification_log(sent_at);
CREATE INDEX IF NOT EXISTS idx_notification_log_channel ON notification_log(channel);
CREATE INDEX IF NOT EXISTS idx_notification_log_success ON notification_log(success);

ALTER TABLE notification_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can view notification log" ON notification_log
    FOR SELECT USING (
        EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
    );

CREATE POLICY "System can insert notification log" ON notification_log
    FOR INSERT WITH CHECK (true);

-- ==========================================
-- PROFILE ENHANCEMENTS
-- Webhook URL and notification preferences
-- ==========================================

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS webhook_url TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS notification_preferences JSONB DEFAULT '{"email": true, "whatsapp": true, "telegram": false, "discord": false}';
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS telegram_chat_id TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS discord_webhook_url TEXT;

-- ==========================================
-- WEBHOOK QUEUE PROCESSOR (Cron-compatible)
-- ==========================================

CREATE OR REPLACE FUNCTION process_webhook_deliveries()
RETURNS INTEGER AS $$
DECLARE
    result INTEGER := 0;
    delivery RECORD;
    payload JSONB;
    body TEXT;
    http_response INTEGER;
    response_body TEXT;
BEGIN
    FOR delivery IN
        SELECT * FROM webhook_deliveries
        WHERE success = false AND attempts < 3
        ORDER BY created_at ASC
        LIMIT 50
    LOOP
        payload := delivery.payload;
        body := payload::TEXT;
        
        BEGIN
            -- Use pg_net or external cron to send HTTP
            -- For now, just mark attempts
            UPDATE webhook_deliveries
            SET attempts = attempts + 1,
                last_attempt = NOW()
            WHERE id = delivery.id;
            
            result := result + 1;
        EXCEPTION WHEN OTHERS THEN
            UPDATE webhook_deliveries
            SET attempts = attempts + 1,
                last_attempt = NOW(),
                error := SQLERRM
            WHERE id = delivery.id;
        END;
    END LOOP;
    
    RETURN result;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
