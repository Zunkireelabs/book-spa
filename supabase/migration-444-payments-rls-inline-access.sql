-- Migration 444 (ZNLY-383, step D of ZNLY-412): payments + bookings_safe stop scanning every booking of the org on each query.
--
-- Why: the payments SELECT policy called the opaque SETOF function accessible_booking_ids(), and bookings_safe called
-- caller_visible_booking_ids() (which calls it). The planner cannot push a filter into a SETOF SECURITY DEFINER function, so every statement
-- first built the whole org's booking-id set, then probed it (prod: payments 150 ids 70 ms vs 1.6 ms without RLS; bookings_safe 7 days, admin
-- 210 ms / 30k buffers vs 5 ms through bookings). The same rule is now written inline, so it becomes an indexed semijoin.
--
-- Same access for every role, exactly (the meaning of accessible_booking_ids(), migration 317):
--   a booking is accessible when its branch is in the caller's org AND (its branch is in get_user_branch_ids(), OR is get_user_branch_id(),
--   OR the caller is admin / admin_viewer). The org check is mandatory. Restricted-staff narrowing is unchanged: the RESTRICTIVE
--   "Restricted staff money rows" policies stay as they are, and bookings_safe keeps its own-bookings-only clause.
--
-- What changes:
--   * NEW view private.accessible_bookings_v(id) (private schema: not exposed by the PostgREST API, so no new /rest/v1 surface; authenticated gets
--     USAGE on the schema, safe because its only other object, outreach_function_config, has no grants): the rule above, owner-privileged (it must NOT go through bookings RLS, which would change who sees
--     payments, e.g. staff that hide customer details). Every helper call is wrapped as (SELECT fn()) so it runs once per statement.
--   * payments policy "Staff can read permitted payments": booking_id IN (SELECT id FROM private.accessible_bookings_v).
--   * bookings_safe: the LIVE definition (428: includes visit_id) with only the WHERE changed to the inline rule.
-- What does NOT change: accessible_booking_ids(), caller_visible_booking_ids(), caller_own_booking_ids() stay defined and untouched (the other
--   *_safe views, _visit_rows, restricted_set_booking_* and the RESTRICTIVE policies still use them). No write policy is touched.
--
-- Gate: scripts/perf/equivalence-payments-rls.sql (count + md5 of visible payments / refunds / bookings_safe ids per role, before == after).
-- Idempotent. Self-recording.
--
-- ROLLBACK (manual), the old definitions:
--   DROP POLICY "Staff can read permitted payments" ON public.payments;
--   CREATE POLICY "Staff can read permitted payments" ON public.payments FOR SELECT TO authenticated
--     USING (booking_id IN (SELECT public.accessible_booking_ids()));
--   bookings_safe: re-run its CREATE OR REPLACE VIEW from migration 428 (identical columns; WHERE id IN (SELECT public.caller_visible_booking_ids())).
--   DROP VIEW private.accessible_bookings_v;  (REVOKE USAGE ON SCHEMA private FROM authenticated; only if nothing else needs it)  DELETE FROM public.schema_migrations WHERE version = '444';

BEGIN;
SET LOCAL lock_timeout = '5s';

GRANT USAGE ON SCHEMA private TO authenticated;
CREATE OR REPLACE VIEW private.accessible_bookings_v AS
SELECT bk.id
FROM public.bookings bk
JOIN public.branches br ON br.id = bk.branch_id
WHERE br.org_id = (SELECT public.get_user_org_id())
  AND (
    bk.branch_id = ANY ((SELECT public.get_user_branch_ids())::uuid[])
    OR bk.branch_id = (SELECT public.get_user_branch_id())
    OR (SELECT public.get_user_role()) IN ('admin'::user_role, 'admin_viewer'::user_role)
  );
REVOKE ALL ON private.accessible_bookings_v FROM PUBLIC, anon;
GRANT SELECT ON private.accessible_bookings_v TO authenticated;

DROP POLICY IF EXISTS "Staff can read permitted payments" ON public.payments;
CREATE POLICY "Staff can read permitted payments" ON public.payments FOR SELECT TO authenticated
  USING (booking_id IN (SELECT id FROM private.accessible_bookings_v));

-- bookings_safe: live definition (migration 428) with only the WHERE changed.
CREATE OR REPLACE VIEW public.bookings_safe AS
SELECT id,
    booking_number,
    branch_id,
    room_id,
    service_id,
    therapist_id,
        CASE
            WHEN public.caller_hides_details() THEN public.mask_person_name(customer_name)
            ELSE customer_name
        END AS customer_name,
        CASE
            WHEN public.caller_hides_details() THEN NULL::text
            ELSE customer_email
        END AS customer_email,
        CASE
            WHEN public.caller_hides_details() THEN public.mask_phone_digits(customer_phone)
            ELSE customer_phone
        END AS customer_phone,
    customer_gender,
    date,
    start_time,
    end_time,
    start_datetime,
    end_datetime,
    status,
    special_requests,
    referred_by,
    payment_status,
        CASE
            WHEN public.caller_hides_prices() THEN NULL::numeric
            ELSE base_amount
        END AS base_amount,
        CASE
            WHEN public.caller_hides_prices() THEN NULL::numeric
            ELSE discount_amount
        END AS discount_amount,
        CASE
            WHEN public.caller_hides_prices() THEN NULL::numeric
            ELSE final_amount
        END AS final_amount,
    discount_status,
    discount_approved_by,
    discount_requested_by,
    discount_requested_to,
    discount_reason,
    service_name_snapshot,
    service_duration_snapshot,
        CASE
            WHEN public.caller_hides_prices() THEN NULL::numeric
            ELSE service_price_snapshot
        END AS service_price_snapshot,
    therapist_name_snapshot,
    room_name_snapshot,
    is_locked,
    booking_group_id,
    created_by,
    created_at,
    updated_at,
    customer_id,
    client_request_id,
    due_holder_name,
    referral_commission_type,
        CASE
            WHEN public.caller_hides_prices() THEN NULL::numeric
            ELSE referral_commission_value
        END AS referral_commission_value,
    customer_account_id,
    referral_source,
    referral_source_detail,
    cancellation_reason,
        CASE
            WHEN public.caller_hides_details() THEN public.mask_person_name(companion_name)
            ELSE companion_name
        END AS companion_name,
        CASE
            WHEN public.caller_hides_details() THEN public.mask_phone_digits(companion_phone)
            ELSE companion_phone
        END AS companion_phone,
    service_category_snapshot,
    gender_preference,
    acknowledged_at,
    acknowledged_by,
        CASE
            WHEN public.caller_hides_prices() THEN NULL::text
            ELSE member_discount
        END AS member_discount,
    availability_override_reason,
    is_walk_in,
        CASE
            WHEN public.caller_hides_details() THEN public.mask_person_name(walk_in_label)
            ELSE walk_in_label
        END AS walk_in_label,
    visit_id
   FROM public.bookings b
  WHERE b.branch_id IN (SELECT br.id FROM public.branches br WHERE br.org_id = (SELECT public.get_user_org_id()))
    AND (
      b.branch_id = ANY ((SELECT public.get_user_branch_ids())::uuid[])
      OR b.branch_id = (SELECT public.get_user_branch_id())
      OR (SELECT public.get_user_role()) IN ('admin'::user_role, 'admin_viewer'::user_role)
    )
    AND (NOT (SELECT public.is_own_bookings_only()) OR b.id IN (SELECT public.caller_own_booking_ids()));

INSERT INTO public.schema_migrations (version, name) VALUES ('444', 'payments-rls-inline-access')
ON CONFLICT (version) DO NOTHING;

COMMIT;
