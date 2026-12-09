-- Migration 485 (ZNLY-598): voucher_customer_matches() computes each side's digits once (same output as 480 / 344).
--   480 wrapped get_user_org_id()/get_user_role() in (SELECT ..), which changed the plan: Sami's regressed 5 -> 71 ms (seq scan of vouchers per
--   customer) and Nuad stayed at 2.2 s (nested loop recomputing right(regexp_replace(..)) on both sides, ~650k regex calls).
--   Now: v = the org's unlinked vouchers (+ role check), c = the org's customers (only when v is not empty), each MATERIALIZED so the digits
--   run once per row; the uniqueness count keeps ALL of the org's customers with that number (the filter is on d itself: d IN (SELECT d FROM v)).
--   Prod read-only measure by PE: Nuad 2.2 s -> 13 ms, Sami's -> ~1 ms, output identical. Golden: supabase/tests/znly-598.sql.
-- g2-ok: no parameters, so there is no generic-vs-custom plan difference; the speed comes from the MATERIALIZED CTEs (PE measured on prod data).
-- Idempotent: CREATE OR REPLACE (grants kept). Rollback (manual): re-run migration 480.

BEGIN;

CREATE OR REPLACE FUNCTION public.voucher_customer_matches()
RETURNS TABLE (voucher_id uuid, customer_id uuid, customer_name text)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH v AS MATERIALIZED (
    SELECT id, right(regexp_replace(guest_info, '\D', '', 'g'), 10) AS d
      FROM public.vouchers
     WHERE org_id = (SELECT get_user_org_id()) AND customer_id IS NULL
       AND length(regexp_replace(COALESCE(guest_info, ''), '\D', '', 'g')) >= 10
       AND (SELECT get_user_role()) IN ('manager', 'admin', 'admin_viewer')
  ), c AS MATERIALIZED (
    SELECT id, full_name, right(regexp_replace(phone, '\D', '', 'g'), 10) AS d
      FROM public.customers
     WHERE org_id = (SELECT get_user_org_id()) AND EXISTS (SELECT 1 FROM v)
       AND length(regexp_replace(COALESCE(phone, ''), '\D', '', 'g')) >= 10
  ), uniq AS (
    SELECT d, min(id::text)::uuid AS id, min(full_name) AS full_name FROM c WHERE d IN (SELECT d FROM v) GROUP BY d HAVING count(*) = 1
  )
  SELECT v.id, u.id, u.full_name FROM v JOIN uniq u ON u.d = v.d;
$$;

INSERT INTO public.schema_migrations (version, name) VALUES ('485', 'voucher-matches-each-side-once') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
