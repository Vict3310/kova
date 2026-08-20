-- Apply this directly in the Supabase SQL editor or via your migration tool.
-- This is the minimal fix for the advisor warnings about RLS being disabled.

ALTER TABLE IF EXISTS public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.shops ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.disputes ENABLE ROW LEVEL SECURITY;

-- Keep the existing policies intact; enabling RLS is the required fix.
-- If your Supabase project was created before these policies were applied,
-- re-run the policy definitions from supabase_schema.sql after this migration.
