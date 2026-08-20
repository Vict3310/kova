-- ============================================================
-- SafeTrade fixes v3 (2026-08-18)
-- Tables/columns required by the security and correctness fixes.
-- Apply: psql "$SUPABASE_DB_URL" -f migrations/fixes_v3.sql
-- ============================================================

-- ------------------------------------------------------------
-- KYC RECORDS (used by /api/kyc/submit)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS kyc_records (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
    tier INTEGER NOT NULL DEFAULT 1,
    full_name TEXT,
    bvn BYTEA,
    nin BYTEA,
    id_document_type TEXT,
    id_document_number TEXT,
    id_document_image_url TEXT,
    business_name TEXT,
    rc_number BYTEA,
    business_address TEXT,
    business_image_url TEXT,
    status TEXT DEFAULT 'pending',
    submitted_at TIMESTAMPTZ DEFAULT NOW(),
    reviewed_at TIMESTAMPTZ,
    reviewed_by UUID REFERENCES profiles(id),
    rejection_reason TEXT
);

ALTER TABLE kyc_records ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own KYC" ON kyc_records
    FOR SELECT USING (profile_id = auth.uid());

CREATE POLICY "Users can insert own KYC" ON kyc_records
    FOR INSERT WITH CHECK (profile_id = auth.uid());

CREATE POLICY "Admins can view all KYC" ON kyc_records
    FOR SELECT USING (
        EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
    );

CREATE POLICY "Admins can update KYC" ON kyc_records
    FOR UPDATE USING (
        EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
    );

CREATE INDEX IF NOT EXISTS idx_kyc_records_profile_id ON kyc_records(profile_id);
CREATE INDEX IF NOT EXISTS idx_kyc_records_status ON kyc_records(status);

-- ------------------------------------------------------------
-- MULTISIG (used by src/lib/multisig.ts)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS multisig_signers (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    safe_address TEXT NOT NULL,
    wallet_address TEXT NOT NULL,
    is_confirmed BOOLEAN DEFAULT true,
    added_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (safe_address, wallet_address)
);

CREATE TABLE IF NOT EXISTS multisig_transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    safe_address TEXT NOT NULL,
    message_hash TEXT NOT NULL,
    message TEXT NOT NULL,
    signer_wallet TEXT,
    confirmations INTEGER DEFAULT 1,
    threshold INTEGER NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (safe_address, message_hash)
);

CREATE INDEX IF NOT EXISTS idx_multisig_tx_safe ON multisig_transactions(safe_address);
CREATE INDEX IF NOT EXISTS idx_multisig_signers_wallet ON multisig_signers(wallet_address);

ALTER TABLE multisig_signers ENABLE ROW LEVEL SECURITY;
ALTER TABLE multisig_transactions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can manage multisig signers" ON multisig_signers
    FOR ALL USING (
        EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
    );

CREATE POLICY "Admins can manage multisig transactions" ON multisig_transactions
    FOR ALL USING (
        EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
    );

-- ------------------------------------------------------------
-- AI CIRCUIT BREAKER CONFIG (used by src/lib/ai-circuit-breaker.ts)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ai_circuit_breaker_config (
    id INTEGER PRIMARY KEY DEFAULT 1,
    state TEXT DEFAULT 'CLOSED',
    consecutive_failures INTEGER DEFAULT 0,
    consecutive_low_confidence INTEGER DEFAULT 0,
    last_activity TIMESTAMPTZ DEFAULT NOW(),
    autonomy_threshold DECIMAL DEFAULT 0.85,
    admin_override BOOLEAN DEFAULT false,
    disabled_at TIMESTAMPTZ,
    disabled_reason TEXT
);

ALTER TABLE ai_circuit_breaker_config ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can manage circuit breaker" ON ai_circuit_breaker_config
    FOR ALL USING (
        EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
    );

-- ------------------------------------------------------------
-- DEALS: add updated_at + escalated_at (used by cron/resolve-disputes)
-- ------------------------------------------------------------
ALTER TABLE deals ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE deals ADD COLUMN IF NOT EXISTS escalated_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION set_deals_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_deals_updated_at ON deals;
CREATE TRIGGER trg_deals_updated_at
    BEFORE UPDATE ON deals
    FOR EACH ROW
    EXECUTE FUNCTION set_deals_updated_at();

CREATE INDEX IF NOT EXISTS idx_deals_updated_status ON deals(updated_at, status);
CREATE INDEX IF NOT EXISTS idx_deals_escalated ON deals(escalated_at) WHERE escalated_at IS NOT NULL;

-- ------------------------------------------------------------
-- DISPUTE EVIDENCE (used by /api/disputes/evidence)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS dispute_evidence (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    dispute_id UUID REFERENCES disputes(id) ON DELETE CASCADE,
    evidence_type TEXT NOT NULL,
    description TEXT,
    uploaded_by TEXT,
    status TEXT DEFAULT 'Uploaded',
    uploaded_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE dispute_evidence ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins can view evidence" ON dispute_evidence
    FOR SELECT USING (
        EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
    );

CREATE POLICY "Parties can view own dispute evidence" ON dispute_evidence
    FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM disputes d
            JOIN deals de ON de.id = d.deal_id
            WHERE d.id = dispute_id AND (
                de.vendor_wallet = (SELECT wallet_address FROM profiles WHERE id = auth.uid())
                OR de.buyer_wallet = (SELECT wallet_address FROM profiles WHERE id = auth.uid())
            )
        )
    );

CREATE POLICY "System can insert evidence" ON dispute_evidence
    FOR INSERT WITH CHECK (true);
-- One shop per owner (needed for profile shop upsert)
ALTER TABLE shops ADD CONSTRAINT shops_owner_id_key UNIQUE (owner_id);
