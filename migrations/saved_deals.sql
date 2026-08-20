-- saved_deals: marketplace wishlist (buyer → deal)
-- Guarded for idempotent re-runs (PG 12+ compatible, no CREATE IF NOT EXISTS for tables).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'saved_deals') THEN
    CREATE TABLE public.saved_deals (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      buyer_wallet text NOT NULL,
      deal_id uuid NOT NULL REFERENCES public.deals_list(id) ON DELETE CASCADE,
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT saved_deals_unique UNIQUE (buyer_wallet, deal_id)
    );

    CREATE INDEX saved_deals_buyer_idx ON public.saved_deals (buyer_wallet);

    ALTER TABLE public.saved_deals ENABLE ROW LEVEL SECURITY;

    CREATE POLICY saved_deals_select_own ON public.saved_deals
      FOR SELECT USING (buyer_wallet = (auth.jwt() ->> 'wallet_address'::text) OR buyer_wallet = (SELECT wallet_address FROM public.profiles WHERE id = auth.uid()));

    CREATE POLICY saved_deals_insert_own ON public.saved_deals
      FOR INSERT WITH CHECK (buyer_wallet = (auth.jwt() ->> 'wallet_address'::text) OR buyer_wallet = (SELECT wallet_address FROM public.profiles WHERE id = auth.uid()));

    CREATE POLICY saved_deals_delete_own ON public.saved_deals
      FOR DELETE USING (buyer_wallet = (auth.jwt() ->> 'wallet_address'::text) OR buyer_wallet = (SELECT wallet_address FROM public.profiles WHERE id = auth.uid()));
  END IF;
END $$;

GRANT SELECT, INSERT, DELETE ON public.saved_deals TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.saved_deals TO service_role;
