-- Platform Metrics RPC
-- Returns all key monitoring stats in a single query for the admin dashboard

CREATE OR REPLACE FUNCTION get_platform_metrics()
RETURNS JSONB AS $$
DECLARE
  result JSONB;
BEGIN
  SELECT jsonb_build_object(
    -- Users
    'total_users',        (SELECT COUNT(*) FROM profiles WHERE deleted_at IS NULL),
    'new_users_today',    (SELECT COUNT(*) FROM profiles WHERE created_at >= NOW() - INTERVAL '24 hours' AND deleted_at IS NULL),
    'new_users_week',     (SELECT COUNT(*) FROM profiles WHERE created_at >= NOW() - INTERVAL '7 days' AND deleted_at IS NULL),
    'vendors',            (SELECT COUNT(*) FROM profiles WHERE role = 'vendor' AND deleted_at IS NULL),

    -- Deals
    'total_deals',        (SELECT COUNT(*) FROM deals),
    'pending_deals',      (SELECT COUNT(*) FROM deals WHERE status = 'Pending'),
    'funded_deals',       (SELECT COUNT(*) FROM deals WHERE status = 'Funded'),
    'released_deals',     (SELECT COUNT(*) FROM deals WHERE status = 'Released'),
    'disputed_deals',     (SELECT COUNT(*) FROM deals WHERE status = 'Disputed'),
    'refunded_deals',     (SELECT COUNT(*) FROM deals WHERE status = 'Refunded'),
    'deals_today',        (SELECT COUNT(*) FROM deals WHERE created_at >= NOW() - INTERVAL '24 hours'),
    'deals_week',         (SELECT COUNT(*) FROM deals WHERE created_at >= NOW() - INTERVAL '7 days'),

    -- Volume (Naira)
    'total_volume_naira',    (SELECT COALESCE(SUM(price_naira), 0) FROM deals),
    'released_volume_naira', (SELECT COALESCE(SUM(price_naira), 0) FROM deals WHERE status = 'Released'),
    'locked_volume_naira',   (SELECT COALESCE(SUM(price_naira), 0) FROM deals WHERE status = 'Funded'),
    'volume_today_naira',    (SELECT COALESCE(SUM(price_naira), 0) FROM deals WHERE created_at >= NOW() - INTERVAL '24 hours'),
    'volume_week_naira',     (SELECT COALESCE(SUM(price_naira), 0) FROM deals WHERE created_at >= NOW() - INTERVAL '7 days'),

    -- Revenue (service fees)
    'total_revenue_naira',   (SELECT COALESCE(SUM(service_fee), 0) FROM deals WHERE status = 'Released'),
    'revenue_week_naira',    (SELECT COALESCE(SUM(service_fee), 0) FROM deals WHERE status = 'Released' AND created_at >= NOW() - INTERVAL '7 days'),

    -- Disputes
    'open_disputes',      (SELECT COUNT(*) FROM disputes WHERE status = 'Open'),
    'resolved_disputes',  (SELECT COUNT(*) FROM disputes WHERE status != 'Open'),
    'dispute_rate',       ROUND(
                            CASE WHEN (SELECT COUNT(*) FROM deals) = 0 THEN 0
                            ELSE (SELECT COUNT(*) FROM deals WHERE status = 'Disputed')::NUMERIC
                                 / (SELECT COUNT(*) FROM deals)::NUMERIC * 100
                            END, 2
                          ),

    -- Daily deal counts for sparkline (last 7 days)
    'daily_deals', (
      SELECT jsonb_agg(jsonb_build_object('date', day, 'count', cnt) ORDER BY day)
      FROM (
        SELECT DATE(created_at) AS day, COUNT(*) AS cnt
        FROM deals
        WHERE created_at >= NOW() - INTERVAL '7 days'
        GROUP BY DATE(created_at)
      ) t
    ),

    -- Top 5 items by deal count
    'top_items', (
      SELECT jsonb_agg(jsonb_build_object('item', item_name, 'count', cnt) ORDER BY cnt DESC)
      FROM (
        SELECT item_name, COUNT(*) AS cnt
        FROM deals
        GROUP BY item_name
        ORDER BY cnt DESC
        LIMIT 5
      ) t
    ),

    'generated_at', NOW()
  ) INTO result;

  RETURN result;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

GRANT EXECUTE ON FUNCTION get_platform_metrics TO service_role;
