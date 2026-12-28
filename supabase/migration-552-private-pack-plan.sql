-- Fitness studio: a private session can be booked "with" a pack. The booking only REMEMBERS the pack; the session is still used up at checkout
-- by redeem_package_session, exactly as before. What is left on a pack counts the unpaid bookings that already plan to use it.
-- Additive: one new table and three functions. No other business calls them.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.booking_pack_plans (
  booking_id  uuid PRIMARY KEY REFERENCES public.bookings(id) ON DELETE CASCADE,
  package_id  uuid NOT NULL REFERENCES public.packages(id) ON DELETE CASCADE,
  created_by  uuid DEFAULT auth.uid(),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_booking_pack_plans_package ON public.booking_pack_plans (package_id);
-- Read and written only through the functions below.
ALTER TABLE public.booking_pack_plans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.booking_pack_plans FROM PUBLIC, anon, authenticated;

-- Sessions nobody has used or planned yet. A paid booking is not counted twice: its session is a redemption already.
CREATE OR REPLACE FUNCTION public._private_pack_left(p_package uuid, p_except uuid DEFAULT NULL)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$
  SELECT (k.sessions_total
          - (SELECT count(*) FROM public.package_redemptions r WHERE r.package_id = k.id)
          - (SELECT count(*) FROM public.booking_pack_plans p JOIN public.bookings b ON b.id = p.booking_id
              WHERE p.package_id = k.id AND b.id IS DISTINCT FROM p_except
                AND b.status NOT IN ('Cancelled', 'No Show') AND b.payment_status <> 'paid'
                AND NOT EXISTS (SELECT 1 FROM public.package_redemptions r WHERE r.package_id = k.id AND r.booking_id = b.id)))::integer
    FROM public.packages k WHERE k.id = p_package
$f$;
REVOKE ALL ON FUNCTION public._private_pack_left(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- The packs one customer can use for a private session on that day, soonest to end first. The same shape as class_pay_options.
CREATE OR REPLACE FUNCTION public.private_pay_options(p_branch uuid, p_service uuid, p_customer uuid, p_date date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE v_org uuid;
BEGIN
  SELECT b.org_id INTO v_org FROM public.branches b JOIN public.organizations o ON o.id = b.org_id
   WHERE b.id = p_branch AND o.industry_type = 'fitness';
  IF v_org IS NULL OR public._class_staff_ok(p_branch, public.current_therapist_id()) IS NOT TRUE THEN
    RAISE EXCEPTION 'NOT_ALLOWED: You cannot book at this location.' USING ERRCODE = 'PT403';
  END IF;
  RETURN jsonb_build_object('drop_ins', true, 'packs', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'total', x.sessions_total, 'ends_on', x.expiry_date, 'left', x.n) ORDER BY x.expiry_date, x.created_at, x.id)
      FROM (SELECT k.id, t.name, k.sessions_total, k.expiry_date, k.created_at, public._private_pack_left(k.id) AS n
              FROM public.packages k JOIN public.package_types t ON t.id = k.package_type_id
             WHERE k.org_id = v_org AND k.customer_id = p_customer AND k.service_id = p_service
               AND k.expiry_date >= GREATEST(p_date, (now() AT TIME ZONE 'Asia/Kathmandu')::date)) x
     WHERE x.n > 0), '[]'::jsonb));
END $f$;
REVOKE ALL ON FUNCTION public.private_pay_options(uuid, uuid, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.private_pay_options(uuid, uuid, uuid, date) TO authenticated;

CREATE OR REPLACE FUNCTION public.booking_plan_pack(p_booking uuid, p_package uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE b public.bookings%ROWTYPE; k public.packages%ROWTYPE;
BEGIN
  SELECT * INTO b FROM public.bookings WHERE id = p_booking;
  IF NOT FOUND OR public._class_staff_ok(b.branch_id, b.therapist_id) IS NOT TRUE
     OR NOT EXISTS (SELECT 1 FROM public.branches x JOIN public.organizations o ON o.id = x.org_id WHERE x.id = b.branch_id AND o.industry_type = 'fitness') THEN
    RAISE EXCEPTION 'NOT_ALLOWED: You cannot change this booking.' USING ERRCODE = 'PT403';
  END IF;
  IF b.class_session_id IS NOT NULL OR b.status IN ('Completed', 'Cancelled', 'No Show') OR b.payment_status = 'paid' THEN
    RAISE EXCEPTION 'BOOKING_DONE: This booking cannot use a pack any more.';
  END IF;
  SELECT * INTO k FROM public.packages WHERE id = p_package AND org_id = (SELECT org_id FROM public.branches WHERE id = b.branch_id) FOR UPDATE;
  IF NOT FOUND OR k.customer_id IS DISTINCT FROM b.customer_id OR k.service_id IS DISTINCT FROM b.service_id THEN
    RAISE EXCEPTION 'PACK_NOT_FOUND: This pack does not work for this session.';
  END IF;
  IF k.expiry_date < b.date THEN RAISE EXCEPTION 'PACK_ENDED: This pack ends before the session.'; END IF;
  IF public._private_pack_left(k.id, b.id) <= 0 THEN RAISE EXCEPTION 'PACK_USED_UP: This pack has nothing left.'; END IF;
  INSERT INTO public.booking_pack_plans (booking_id, package_id) VALUES (b.id, k.id)
  ON CONFLICT (booking_id) DO UPDATE SET package_id = EXCLUDED.package_id, created_by = auth.uid(), created_at = now();
END $f$;
REVOKE ALL ON FUNCTION public.booking_plan_pack(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.booking_plan_pack(uuid, uuid) TO authenticated;

-- The pack the checkout should start with; NULL = none.
CREATE OR REPLACE FUNCTION public.booking_planned_pack(p_booking uuid)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $f$
  SELECT p.package_id FROM public.booking_pack_plans p JOIN public.bookings b ON b.id = p.booking_id
   WHERE p.booking_id = p_booking AND public._class_can_read(b.branch_id, b.therapist_id)
$f$;
REVOKE ALL ON FUNCTION public.booking_planned_pack(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.booking_planned_pack(uuid) TO authenticated;

INSERT INTO public.schema_migrations (version, name) VALUES ('552', 'private-pack-plan') ON CONFLICT (version) DO NOTHING;
NOTIFY pgrst, 'reload schema';
COMMIT;
