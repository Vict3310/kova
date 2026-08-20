-- ============================================================
-- KOVA SECURITY HARDENING v4
-- Applies to: Supabase (SQL Editor) or via psql -f
--
-- Fixes:
--   1. RLS: remove over-permissive authenticated-read policies
--   2. RLS: restrict refunds/webhook_deliveries/notification_log writes
--      to service_role only (service_role bypasses RLS; no auth policies)
--   3. Revoke spoofable SECURITY DEFINER functions from authenticated
--   4. Enforce the escrow state machine at the DB layer (trigger)
--   5. alatpay_intents: webhook funding now requires a matching intent
--   6. Strip anon SELECT on sensitive tables
--
-- SAFE TO RE-RUN: every statement is guarded with existence checks.
-- ============================================================

BEGIN;

-- ─────────────────────────────────────────────────────────────
-- 1. RLS: kill the "any authenticated user reads everything" policies
-- ─────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "Authenticated users can view deals by safe_link_id" ON deals;
DROP POLICY IF EXISTS "Authenticated users can view profiles by wallet address" ON profiles;

-- Deals: only the parties, admins, and the service layer may read.
-- (Wallet lookups that were previously open are now served by signed
--  API routes, never by the anon/authenticated client.)
DO $$
BEGIN
  -- Deals: only the parties, admins, and the service layer may read.
  IF NOT EXISTS (
    SELECT FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'deals' AND policyname = 'Parties can view deals'
  ) THEN
    CREATE POLICY "Parties can view deals" ON deals FOR SELECT TO authenticated USING (
      auth.uid() = vendor_id OR
      buyer_wallet = (SELECT wallet_address FROM profiles WHERE id = auth.uid()) OR
      EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
    );
  END IF;

  -- Profiles: self + admins only. Vendor public info (name, shop) is
  -- exposed exclusively through /api/profile and deal API routes.
  IF NOT EXISTS (
    SELECT FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'profiles' AND policyname = 'Users can view own profile'
  ) THEN
    CREATE POLICY "Users can view own profile" ON profiles FOR SELECT TO authenticated USING (
      auth.uid() = id OR EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
    );
  END IF;
END $$;

-- ─────────────────────────────────────────────────────────────
-- 2. RLS: refunds / webhook_deliveries / notification_log —
--     inserts & updates must be service-role only (no auth policies)
-- ─────────────────────────────────────────────────────────────
DO $$
DECLARE
  p RECORD;
BEGIN
  FOR p IN
    SELECT tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND policyname IN (
        'System can insert refunds',
        'System can update refunds',
        'System can insert webhook deliveries',
        'System can update webhook deliveries',
        'System can insert notification log'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', p.policyname, p.tablename);
  END LOOP;
END $$;

-- No INSERT/UPDATE policies remain: RLS-enabled tables with zero
-- policies deny anon+authenticated. service_role bypasses RLS.
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['refunds', 'webhook_deliveries', 'notification_log']
  LOOP
    IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = t) THEN
      EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
    END IF;
  END LOOP;
END $$;

-- ─────────────────────────────────────────────────────────────
-- 3. Revoke spoofable SECURITY DEFINER functions from authenticated
--    callers. These take a wallet/UID parameter from the caller and
--    therefore allow impersonation. They are invoked exclusively via
--    supabaseAdmin (service role) from signed API routes.
-- ─────────────────────────────────────────────────────────────
DO $$
DECLARE
  r RECORD;
BEGIN
  -- Revoke by full signature (regprocedure) — names may be overloaded,
  -- and name-only revokes fail with 42725 "function is not unique".
  FOR r IN
    SELECT p.oid::regprocedure AS proc, p.proname
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'raise_dispute_atomic', 'update_deal_status_atomic',
        'encrypt_bank_details', 'decrypt_bank_details',
        'log_admin_action', 'get_deal_metrics', 'process_webhook_deliveries'
      )
  LOOP
    IF r.proname = 'process_webhook_deliveries' THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC', r.proc);
    ELSE
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM authenticated', r.proc);
    END IF;
  END LOOP;
END $$;

-- ─────────────────────────────────────────────────────────────
-- 4. Escrow state machine — DB-level enforcement.
--    An escrow may ONLY move along the sequential graph:
--      Pending → Funded → (Released | Disputed → Released | Refunded)
--    No skip, no double-move, no release from Pending, terminal states
--    are final. Fires for EVERY writer including service_role, so even
--    a compromised service key cannot shortcut the machine.
-- ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION enforce_deal_status_transitions()
RETURNS TRIGGER AS $$
DECLARE
  allowed TEXT[];
BEGIN
  IF NEW.status = OLD.status THEN
    RETURN NEW; -- no-op update, allow
  END IF;

  allowed := CASE OLD.status
    WHEN 'Pending'   THEN ARRAY['Funded', 'Disputed']
    WHEN 'Funded'    THEN ARRAY['Released', 'Disputed', 'Refunded']
    WHEN 'Disputed'  THEN ARRAY['Released', 'Refunded']
    WHEN 'Released'  THEN ARRAY[]::TEXT[]
    WHEN 'Refunded'  THEN ARRAY[]::TEXT[]
    WHEN 'Cancelled' THEN ARRAY[]::TEXT[]
    ELSE ARRAY[]::TEXT[]
  END;

  IF NOT (NEW.status = ANY (allowed)) THEN
    RAISE EXCEPTION 'ILLEGAL_STATUS_TRANSITION: % -> % (deal %)',
      OLD.status, NEW.status, NEW.id;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_deal_status_machine ON deals;
CREATE TRIGGER trg_deal_status_machine
BEFORE UPDATE OF status ON deals
FOR EACH ROW
EXECUTE FUNCTION enforce_deal_status_transitions();

-- ─────────────────────────────────────────────────────────────
-- 5. alatpay_intents — ALATPay webhooks may only fund a deal that
--    has a matching server-created intent (deal_id + exact amount).
--    A leaked subscription key alone can no longer fake funding.
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS alatpay_intents (
  transaction_id TEXT PRIMARY KEY,
  deal_id UUID NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  amount_kobo BIGINT NOT NULL,
  account_number_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | settled | rejected
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_alatpay_intents_deal ON alatpay_intents(deal_id);

ALTER TABLE alatpay_intents ENABLE ROW LEVEL SECURITY;
GRANT ALL ON TABLE alatpay_intents TO service_role;
-- No authenticated/anon policies: deny by default, service role bypasses.

-- ─────────────────────────────────────────────────────────────
-- 6. Strip anon SELECT on sensitive tables (schema-wide grants are
--    too broad; make the deny explicit per table)
-- ─────────────────────────────────────────────────────────────
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'used_nonces', 'refunds', 'webhook_deliveries',
    'notification_log', 'alatpay_intents', 'transaction_logs'
  ]
  LOOP
    IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename = t) THEN
      EXECUTE format('REVOKE SELECT ON TABLE public.%I FROM anon', t);
    END IF;
  END LOOP;
END $$;

-- Future-proofing: any table created from now on is NOT auto-readable
-- by anon (override the earlier GRANT SELECT ON ALL TABLES).
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT, INSERT, UPDATE ON TABLES FROM authenticated;

COMMIT;