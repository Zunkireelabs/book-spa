-- Migration 488 (ZNLY-523): a signed-in user reads only their own org's branches.
--   Prod had "Users can read branches" = (org_id = get_user_org_id() OR is_active = true): any signed-in user of any org could read every
--   active branch of every org (address, phone, maps_url, org_id, booking settings). That policy was never in a migration (prod drift),
--   so both names are dropped IF EXISTS and the one policy is recreated: works whether or not either exists.
--   Not touched: anon policies (public booking pages; own follow-up ticket) and "customer reads own org branches" (customer accounts).
--   (SELECT get_user_org_id()) = one evaluation per statement, not per row.
-- g2-ok: policy only, no function.
-- Idempotent. Rollback (manual): recreate "Users can read branches" with the OR (prod baseline line 28487).

BEGIN;

DROP POLICY IF EXISTS "Users can read branches" ON public.branches;
DROP POLICY IF EXISTS "Users can read own org branches" ON public.branches;

CREATE POLICY "Users can read own org branches" ON public.branches
  FOR SELECT TO authenticated
  USING (org_id = (SELECT public.get_user_org_id()));

INSERT INTO public.schema_migrations (version, name) VALUES ('488', 'branches-read-own-org') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
