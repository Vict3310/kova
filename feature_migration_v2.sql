/**
 * SafeTrade — Feature Migration v2
 *
 * Adds tables and columns for:
 *  1. Public deal listings (search, filter, categories)
 *  2. Ratings & reviews
 *  3. Payout/withdrawal tracking
 *  4. Dispute evidence portal
 *  5. Analytics dashboard
 *  6. Notification email log (SendByte)
 */

-- ── 1. Public Deal Listings ────────────────────────────────────────────
-- Separate from escrow deals — these are public marketplace listings
CREATE TABLE IF NOT EXISTS deals_list (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    vendor_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
    vendor_wallet TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    category TEXT NOT NULL DEFAULT 'General',
    price_celo DECIMAL NOT NULL,
    price_naira DECIMAL NOT NULL,
    image_url TEXT,
    location TEXT,
    status TEXT DEFAULT 'Active',              -- Active, Paused, Sold, Archived
    is_featured BOOLEAN DEFAULT false,
    view_count INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_deals_list_status ON deals_list(status);
CREATE INDEX IF NOT EXISTS idx_deals_list_category ON deals_list(category);
CREATE INDEX IF NOT EXISTS idx_deals_list_price ON deals_list(price_naira);
CREATE INDEX IF NOT EXISTS idx_deals_list_created ON deals_list(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_deals_list_featured ON deals_list(is_featured) WHERE is_featured = true;

ALTER TABLE deals_list ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public can view active deals" ON deals_list
    FOR SELECT USING (status = 'Active');
CREATE POLICY "Vendors can manage own deals" ON deals_list
    FOR ALL USING (auth.uid() = vendor_id);
CREATE POLICY "Admins can manage all deals" ON deals_list
    FOR ALL USING (
        EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
    );

-- ── 2. Ratings & Reviews ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS deal_ratings (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    deal_id UUID REFERENCES deals(id) ON DELETE CASCADE,
    reviewer_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
    rated_wallet TEXT NOT NULL,             -- Wallet being rated
    rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
    category TEXT NOT NULL,                  -- 'item_quality', 'communication', 'delivery', 'overall'
    comment TEXT,
    is_public BOOLEAN DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Composite: one review per buyer per deal
CREATE UNIQUE INDEX IF NOT EXISTS idx_ratings_deal_buyer ON deal_ratings(deal_id, reviewer_id);
CREATE INDEX IF NOT EXISTS idx_ratings_wallet ON deal_ratings(rated_wallet);
CREATE INDEX IF NOT EXISTS idx_ratings_rating ON deal_ratings(rating);

ALTER TABLE deal_ratings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Anyone can view ratings" ON deal_ratings FOR SELECT USING (true);
CREATE POLICY "Buyers can rate deals they participated in" ON deal_ratings
    FOR INSERT WITH CHECK (
        auth.uid() = reviewer_id
        AND EXISTS (
            SELECT 1 FROM deals d
            WHERE d.id = deal_id AND d.buyer_wallet = (SELECT wallet_address FROM profiles WHERE id = auth.uid())
        )
    );
CREATE POLICY "Users can update own ratings" ON deal_ratings
    FOR UPDATE USING (auth.uid() = reviewer_id);

-- ── 3. Payouts / Withdrawals ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS payouts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
    deal_id UUID REFERENCES deals(id),        -- Source deal (optional — balance-based)
    amount_naira DECIMAL NOT NULL,
    bank_name TEXT,
    account_number TEXT,
    account_name TEXT,
    status TEXT DEFAULT 'Pending',            -- Pending, Processing, Completed, Failed, Refunded
    reference TEXT,                           -- Paystack/Transfer reference
    provider TEXT DEFAULT 'paystack_transfer',
    error_message TEXT,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payouts_profile ON payouts(profile_id);
CREATE INDEX IF NOT EXISTS idx_payouts_status ON payouts(status);
CREATE INDEX IF NOT EXISTS idx_payouts_created ON payouts(created_at DESC);

ALTER TABLE payouts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own payouts" ON payouts
    FOR SELECT USING (auth.uid() = profile_id);
CREATE POLICY "Admins can view all payouts" ON payouts
    FOR SELECT USING (
        EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
    );
CREATE POLICY "Users can create payouts" ON payouts
    FOR INSERT WITH CHECK (auth.uid() = profile_id);

-- ── 4. Dispute Evidence ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS dispute_evidence (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    dispute_id UUID REFERENCES disputes(id) ON DELETE CASCADE,
    uploader_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
    evidence_type TEXT NOT NULL,              -- receipt, screenshot, chat_log, document
    description TEXT,
    file_url TEXT,                            -- URL to uploaded file (S3, IPFS, etc.)
    file_name TEXT,
    uploaded_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_evidence_dispute ON dispute_evidence(dispute_id);
CREATE INDEX IF NOT EXISTS idx_evidence_uploader ON dispute_evidence(uploader_id);

ALTER TABLE dispute_evidence ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Dispute parties can view evidence" ON dispute_evidence
    FOR SELECT USING (
        auth.uid() = uploader_id
        OR EXISTS (
            SELECT 1 FROM disputes d
            WHERE d.id = dispute_id AND (
                d.raised_by = auth.uid()
                OR EXISTS (SELECT 1 FROM deals dl WHERE dl.id = d.deal_id AND dl.vendor_id = auth.uid())
                OR EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
            )
        )
    );
CREATE POLICY "Dispute parties can upload evidence" ON dispute_evidence
    FOR INSERT WITH CHECK (
        auth.uid() = uploader_id
        OR EXISTS (
            SELECT 1 FROM disputes d
            WHERE d.id = dispute_id AND EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
        )
    );

-- ── 5. Analytics Dashboard ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS analytics_events (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    event_type TEXT NOT NULL,
    event_category TEXT,            -- deal, payout, kyc, dispute, auth
    actor_id UUID REFERENCES profiles(id),
    metadata JSONB,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_analytics_type ON analytics_events(event_type);
CREATE INDEX IF NOT EXISTS idx_analytics_category ON analytics_events(event_category);
CREATE INDEX IF NOT EXISTS idx_analytics_created ON analytics_events(created_at DESC);

ALTER TABLE analytics_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Admins can view analytics" ON analytics_events
    FOR SELECT USING (
        EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
    );

-- ── 6. Notification Email Log (SendByte) ────────────────────────────
-- Use existing notification_log table from notification service
-- Add email-specific tracking
ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS email_subject TEXT;
ALTER TABLE notification_log ADD COLUMN IF NOT EXISTS email_template TEXT;

-- ── 7. Enhance Profiles ─────────────────────────────────────────────
-- Add fields used by multiple features
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS bank_name TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS bank_account_number TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS bank_account_name TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS kyc_tier INTEGER DEFAULT 1;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS kyc_status TEXT DEFAULT 'pending';
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS rating_avg DECIMAL DEFAULT 0;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS rating_count INTEGER DEFAULT 0;

-- ── 8. Materialized View: Vendor Stats ──────────────────────────────
-- Refresh periodically via cron
CREATE MATERIALIZED VIEW IF NOT EXISTS vendor_stats AS
SELECT
    p.wallet_address,
    p.full_name,
    COALESCE(avg(dr.rating), 0)::decimal(3,2) as avg_rating,
    count(dr.id) as total_reviews,
    count(DISTINCT d.id) as total_deals
FROM profiles p
LEFT JOIN deal_ratings dr ON dr.rated_wallet = p.wallet_address
LEFT JOIN deals d ON d.vendor_wallet = p.wallet_address
WHERE p.role = 'vendor'
GROUP BY p.wallet_address, p.full_name;

CREATE UNIQUE INDEX IF NOT EXISTS idx_vendor_stats_wallet ON vendor_stats(wallet_address);
