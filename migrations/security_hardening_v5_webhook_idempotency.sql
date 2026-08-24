-- Security hardening: enforce webhook idempotency at the database level.
-- The application previously relied on a check-then-insert pattern which has a
-- TOCTOU window under concurrent webhook deliveries. A UNIQUE constraint makes
-- the insert itself the idempotency gate (23505 = duplicate).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'processed_payments_reference_key'
  ) THEN
    ALTER TABLE processed_payments
      ADD CONSTRAINT processed_payments_reference_key UNIQUE (reference);
  END IF;
END $$;
