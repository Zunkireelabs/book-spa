-- Migration 480 (ZNLY-576): the Vouchers page's customer matches are fast (same output).
--   voucher_customer_matches() (migration 344) filtered with a bare get_user_org_id() / get_user_role(). Those are SECURITY DEFINER calls, so
--   when the planner seq-scans customers (prod: the caller's org is most of the table) they ran once PER ROW, each a users lookup:
--   2.3 s / 49k buffer hits a call on prod (local, forced seq scan, 20k customers: 56k hits / 270 ms). Wrapped in (SELECT ...) they are
--   initplans, run once a call (local: 3.7k hits / 41 ms). Nothing else changes: same body, signature, INVOKER, grants (kept by OR REPLACE).
--   Golden check old vs new: supabase/tests/znly-576.sql.
-- Idempotent: CREATE OR REPLACE. Rollback (manual): re-run voucher_customer_matches from migration 344.

BEGIN;

CREATE OR REPLACE FUNCTION public.voucher_customer_matches()
RETURNS TABLE (voucher_id uuid, customer_id uuid, customer_name text)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH c AS (
    SELECT id, full_name, right(regexp_replace(phone, '\D', '', 'g'), 10) AS d
      FROM public.customers
     WHERE org_id = (SELECT get_user_org_id()) AND length(regexp_replace(COALESCE(phone, ''), '\D', '', 'g')) >= 10
  ), uniq AS (
    SELECT d, min(id::text)::uuid AS id, min(full_name) AS full_name FROM c GROUP BY d HAVING count(*) = 1
  )
  SELECT v.id, u.id, u.full_name
    FROM public.vouchers v
    JOIN uniq u ON u.d = right(regexp_replace(v.guest_info, '\D', '', 'g'), 10)
   WHERE v.org_id = (SELECT get_user_org_id())
     AND v.customer_id IS NULL
     AND length(regexp_replace(COALESCE(v.guest_info, ''), '\D', '', 'g')) >= 10
     AND (SELECT get_user_role()) IN ('manager', 'admin', 'admin_viewer');
$$;

INSERT INTO public.schema_migrations (version, name) VALUES ('480', 'voucher-customer-matches-speed') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
