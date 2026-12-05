-- Migration 455: building blocks for the one-request-per-screen RPCs (ZNLY-495, ADR docs/adr/ZNLY-495-one-request-per-screen.md).
--
--   _screen_restricted()                    true when the caller is a restricted login: own-only calendar, hidden customer details or hidden
--                                           prices. The ONE predicate the screen RPCs use to decide "read the *_safe view" / "return nothing"
--                                           (ADR 1.3: any of the three flags, never one OR copied per table).
--   service_eligibility_for_branch(branch)  { serviceId: [therapistId] } for one branch's staff plus the home-branch staff transferred in:
--                                           the rule fetchServiceStaffIndex(branchId) already applies (ZNLY-490), as one indexed read instead of
--                                           the whole 7.8 k-row service_therapists table. Same rule is embedded later by get_bookings_screen.
--
-- Deliberately NOT here (ADR 1.3 names them): per-table helpers _screen_bookings / _screen_customers. A function returning
-- SETOF bookings_safe / customers_safe ties its row type to the view, and migration 393 replaces those views with DROP VIEW + CREATE VIEW,
-- which would then fail ("other objects depend on it"). They are added with the first RPC that reads them (Bookings, migration 457), in a
-- form that does not pin the view type.
--
-- SECURITY INVOKER, no table / policy / role change: every read goes through the caller's RLS. No anon.
-- Idempotent. Reversible:
--   DROP FUNCTION IF EXISTS public.service_eligibility_for_branch(uuid);
--   DROP FUNCTION IF EXISTS public._screen_restricted();
BEGIN;

CREATE OR REPLACE FUNCTION public._screen_restricted()
RETURNS boolean
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public' AS $$
  SELECT (SELECT public.caller_hides_details()) OR (SELECT public.caller_hides_prices()) OR (SELECT public.is_own_bookings_only());
$$;

CREATE OR REPLACE FUNCTION public.service_eligibility_for_branch(p_branch_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public' AS $$
WITH homes AS (
  SELECT p_branch_id AS id
  UNION
  -- transfers that still matter: not reverted, not already ended (revert_at empty, or today / later on the Nepal calendar)
  SELECT t.branch_id
  FROM staff_transfers st JOIN therapists t ON t.id = st.therapist_id
  WHERE st.to_branch_id = p_branch_id AND st.reverted = false
    AND (st.revert_at IS NULL OR st.revert_at >= ((now() AT TIME ZONE 'Asia/Kathmandu')::date)::timestamptz)
), e AS (
  SELECT x.service_id, array_agg(x.therapist_id ORDER BY x.therapist_id) AS ids
  FROM service_therapists x
  WHERE x.therapist_id IN (SELECT t.id FROM therapists t WHERE t.branch_id IN (SELECT h.id FROM homes h))
  GROUP BY x.service_id
)
SELECT coalesce(jsonb_object_agg(e.service_id, to_jsonb(e.ids)), '{}'::jsonb) FROM e;
$$;

REVOKE ALL ON FUNCTION public._screen_restricted() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.service_eligibility_for_branch(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._screen_restricted() TO authenticated;
GRANT EXECUTE ON FUNCTION public.service_eligibility_for_branch(uuid) TO authenticated;

INSERT INTO public.schema_migrations (version, name)
VALUES ('455', 'screen-helpers-service-eligibility')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
