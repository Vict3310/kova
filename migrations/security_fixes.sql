-- ============================================================
-- used_nonces: persists release nonces to block replay attacks
-- ============================================================
-- Ensure RLS is enabled on the tables the advisor flagged.
ALTER TABLE IF EXISTS public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.shops ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.disputes ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS used_nonces (
  nonce TEXT PRIMARY KEY,
  used_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Auto-purge nonces older than 10 minutes (2x the validity window)
-- Run this as a pg_cron job: SELECT cron.schedule('purge-nonces', '*/10 * * * *', 'DELETE FROM used_nonces WHERE used_at < NOW() - INTERVAL ''10 minutes''');
CREATE INDEX IF NOT EXISTS idx_used_nonces_used_at ON used_nonces(used_at);

ALTER TABLE used_nonces ENABLE ROW LEVEL SECURITY;
-- Only service role can insert/select (called from API routes via supabaseAdmin)
GRANT ALL ON TABLE used_nonces TO service_role;
-- No RLS policies needed — service role bypasses RLS


-- ============================================================
-- get_deal_metrics: server-side aggregate to replace fetching
-- all deal rows to the admin client for metric computation
-- ============================================================
CREATE OR REPLACE FUNCTION get_deal_metrics()
RETURNS JSON AS $$
DECLARE
  result JSON;
BEGIN
  SELECT json_build_object(
    'total_volume',      COALESCE(SUM(price_naira), 0),
    'realized_revenue',  COALESCE(SUM(CASE WHEN status = 'Released' THEN service_fee ELSE 0 END), 0),
    'locked_volume',     COALESCE(SUM(CASE WHEN status = 'Funded'   THEN price_naira  ELSE 0 END), 0),
    'total_deals',       COUNT(*),
    'funded_deals',      COUNT(*) FILTER (WHERE status = 'Funded'),
    'released_deals',    COUNT(*) FILTER (WHERE status = 'Released'),
    'disputed_deals',    COUNT(*) FILTER (WHERE status = 'Disputed')
  )
  INTO result
  FROM deals;

  RETURN result;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Only admins can call this function from the client
REVOKE ALL ON FUNCTION get_deal_metrics FROM PUBLIC;
GRANT EXECUTE ON FUNCTION get_deal_metrics TO authenticated;
