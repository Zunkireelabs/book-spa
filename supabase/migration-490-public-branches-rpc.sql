-- Migration 490 (ZNLY-613, step 1 of 2, additive): the public booking pages read branches through one function, not the table.
--   Today anon can SELECT every active branch of every org (2 anon policies + GRANT ALL, prod baseline). This adds
--   public_branches(p_org_slug, p_branch_id): the active branches of ONE active org, booking-page columns only
--   (no org_id, no ops settings). A branch id only ever returns an active branch of that org.
--   check_branch_online_capacity() read branches as the caller; once anon has no table read it would see NULL and stop
--   enforcing the cap (fail open), so it becomes SECURITY DEFINER first (search_path already pinned to public).
--   NOT in this migration: dropping the anon policies / REVOKE on branches (step 2, after the marketplace moves to this RPC).
-- Idempotent. Rollback: DROP FUNCTION public.public_branches(text, uuid); ALTER FUNCTION public.check_branch_online_capacity() SECURITY INVOKER;

BEGIN;

CREATE OR REPLACE FUNCTION public.public_branches(p_org_slug text, p_branch_id uuid DEFAULT NULL)
RETURNS TABLE (
  id uuid, name text, address text, phone text, is_active boolean, open_time time, close_time time,
  maps_url text, photo_url text, online_booking_capacity integer, advance_booking_days integer,
  excluded_service_categories text[]
)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public'
SET plan_cache_mode TO 'force_custom_plan'
AS $fn$
BEGIN
  RETURN QUERY
  SELECT b.id, b.name, b.address, b.phone, b.is_active, b.open_time, b.close_time,
         b.maps_url, b.photo_url, b.online_booking_capacity, b.advance_booking_days, b.excluded_service_categories
  FROM public.organizations o
  JOIN public.branches b ON b.org_id = o.id AND b.is_active
  WHERE o.slug = p_org_slug AND o.is_active
    AND (p_branch_id IS NULL OR b.id = p_branch_id)
  ORDER BY b.name;
END;
$fn$;

REVOKE ALL ON FUNCTION public.public_branches(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.public_branches(text, uuid) TO anon, authenticated;

ALTER FUNCTION public.check_branch_online_capacity() SECURITY DEFINER;
ALTER FUNCTION public.check_branch_online_capacity() SET search_path = public;

INSERT INTO public.schema_migrations (version, name) VALUES ('490', 'public-branches-rpc') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
