-- Migration 450 (ZNLY-469, follow-up of ZNLY-383/445): payments + bookings reads stop scanning the whole org, and own-only staff stop paying a full-table scan.
--
-- Why (local EXPLAIN ANALYZE on 40k bookings / 24k payments, after 445+446; plan: temp_ss/plan-469-payments-rls-speed.md):
--   R1  445 made the payments policy `booking_id IN (SELECT id FROM private.accessible_bookings_v)`, but RLS keeps an uncorrelated IN as a hashed
--       SubPlan: Seq Scan of ALL payments, filtered against a hash of every booking of the org (cost = org size, same for every role).
--       A correlated EXISTS on the booking id becomes a primary-key probe per payments row (admin, 150 ids: 10.9 ms / 4.7k buffers -> 0.6 ms / 1.0k).
--   R2  Own-only staff (calendar_visibility own/own_view) still ran caller_own_booking_ids() in 3 places (payments + 4 other money tables' RESTRICTIVE policies,
--       the bookings RESTRICTIVE policy "Own bookings only when restricted", the bookings_safe tail): an opaque SETOF SECURITY DEFINER function
--       that scans every booking and calls current_therapist_id() per row (42.9k buffers alone). own-staff payments 413 ms / 50k -> 0.7 ms / 1.1k.
--   R3  bookings_safe called the 12 masking helpers caller_hides_details()/caller_hides_prices() once PER ROW (each a SECURITY DEFINER users lookup),
--       for every role: a 333-row day cost 38 ms / 8.4k buffers for ADMIN. Wrapped as (SELECT ...) they run once per statement (0.8 ms / 396).
--
-- Same access for every role, exactly (the meaning of caller_own_booking_ids(), migration 393: the booking's therapist_id is the caller's linked therapist,
-- or the caller's therapist has a booking_therapists row for it; no linked therapist = nothing). Gate: scripts/perf/equivalence-negatives-469.sql
-- (before == after for 8 logins x 7 tables, content hash included; 0 cross-org / cross-branch / cross-therapist rows).
--
-- What changes:
--   * NEW view private.own_bookings_v(id): the own-bookings set, owner-privileged (must not go through bookings RLS), helper called once per statement.
--     Grants follow 445: REVOKE PUBLIC/anon, GRANT SELECT authenticated.
--   * payments "Staff can read permitted payments": correlated EXISTS on private.accessible_bookings_v (the 445 view, untouched).
--   * RESTRICTIVE "Restricted staff money rows" on payments, payment_refunds, booking_tips, product_sales, product_sale_payments: the own-only branch reads
--     private.own_bookings_v via a correlated EXISTS. `NOT caller_hides_prices()` unchanged.
--   * bookings RESTRICTIVE "Own bookings only when restricted": same.
--   * bookings_safe: CREATE OR REPLACE (columns, owner, grants, reloptions preserved), masking helpers wrapped, own-only tail through the view.
-- What does NOT change: accessible_booking_ids(), caller_visible_booking_ids(), caller_own_booking_ids() stay defined (the other *_safe views,
--   _visit_rows, restricted_set_booking_* still use them). No write policy, no permissive refunds policy (446).
--
-- Idempotent. Self-recording.
--
-- ROLLBACK (manual): re-run the policy / view definitions from migrations 393 (money rows, bookings_safe), 404 (bookings own-only policy), 445
--   (payments policy, bookings_safe), then DROP VIEW private.own_bookings_v; DELETE FROM public.schema_migrations WHERE version = '450';

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE VIEW private.own_bookings_v AS
SELECT b.id FROM public.bookings b WHERE b.therapist_id = (SELECT public.current_therapist_id())
UNION
SELECT bt.booking_id FROM public.booking_therapists bt WHERE bt.therapist_id = (SELECT public.current_therapist_id());
REVOKE ALL ON private.own_bookings_v FROM PUBLIC, anon;
GRANT SELECT ON private.own_bookings_v TO authenticated;

DROP POLICY IF EXISTS "Staff can read permitted payments" ON public.payments;
CREATE POLICY "Staff can read permitted payments" ON public.payments FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM private.accessible_bookings_v v WHERE v.id = payments.booking_id));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['payments','payment_refunds','booking_tips','product_sales'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Restricted staff money rows" ON public.%I', t);
    EXECUTE format($p$CREATE POLICY "Restricted staff money rows" ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated
      USING (NOT (SELECT public.caller_hides_prices())
             AND (NOT (SELECT public.is_own_bookings_only())
                  OR EXISTS (SELECT 1 FROM private.own_bookings_v o WHERE o.id = %I.booking_id)))$p$, t, t);
  END LOOP;
END $$;

DROP POLICY IF EXISTS "Restricted staff money rows" ON public.product_sale_payments;
CREATE POLICY "Restricted staff money rows" ON public.product_sale_payments AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT public.caller_hides_prices())
         AND (NOT (SELECT public.is_own_bookings_only())
              OR EXISTS (SELECT 1 FROM public.product_sales ps JOIN private.own_bookings_v o ON o.id = ps.booking_id
                         WHERE ps.id = product_sale_payments.sale_id)));

DROP POLICY IF EXISTS "Own bookings only when restricted" ON public.bookings;
CREATE POLICY "Own bookings only when restricted" ON public.bookings AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT public.is_own_bookings_only())
         OR EXISTS (SELECT 1 FROM private.own_bookings_v o WHERE o.id = bookings.id));

-- bookings_safe: the 445 definition; only the masking helpers (wrapped) and the own-only tail changed.
CREATE OR REPLACE VIEW public.bookings_safe AS
SELECT id,
    booking_number,
    branch_id,
    room_id,
    service_id,
    therapist_id,
        CASE
            WHEN (SELECT public.caller_hides_details()) THEN public.mask_person_name(customer_name)
            ELSE customer_name
        END AS customer_name,
        CASE
            WHEN (SELECT public.caller_hides_details()) THEN NULL::text
            ELSE customer_email
        END AS customer_email,
        CASE
            WHEN (SELECT public.caller_hides_details()) THEN public.mask_phone_digits(customer_phone)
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
            WHEN (SELECT public.caller_hides_prices()) THEN NULL::numeric
            ELSE base_amount
        END AS base_amount,
        CASE
            WHEN (SELECT public.caller_hides_prices()) THEN NULL::numeric
            ELSE discount_amount
        END AS discount_amount,
        CASE
            WHEN (SELECT public.caller_hides_prices()) THEN NULL::numeric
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
            WHEN (SELECT public.caller_hides_prices()) THEN NULL::numeric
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
            WHEN (SELECT public.caller_hides_prices()) THEN NULL::numeric
            ELSE referral_commission_value
        END AS referral_commission_value,
    customer_account_id,
    referral_source,
    referral_source_detail,
    cancellation_reason,
        CASE
            WHEN (SELECT public.caller_hides_details()) THEN public.mask_person_name(companion_name)
            ELSE companion_name
        END AS companion_name,
        CASE
            WHEN (SELECT public.caller_hides_details()) THEN public.mask_phone_digits(companion_phone)
            ELSE companion_phone
        END AS companion_phone,
    service_category_snapshot,
    gender_preference,
    acknowledged_at,
    acknowledged_by,
        CASE
            WHEN (SELECT public.caller_hides_prices()) THEN NULL::text
            ELSE member_discount
        END AS member_discount,
    availability_override_reason,
    is_walk_in,
        CASE
            WHEN (SELECT public.caller_hides_details()) THEN public.mask_person_name(walk_in_label)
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
    AND (NOT (SELECT public.is_own_bookings_only()) OR b.id IN (SELECT id FROM private.own_bookings_v));

INSERT INTO public.schema_migrations (version, name) VALUES ('450', 'payments-rls-exists-own-view')
ON CONFLICT (version) DO NOTHING;

COMMIT;
