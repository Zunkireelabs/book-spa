-- Migration 482 (ZNLY-582): a combo's own lines never clash by copied staff.
--   Online customers pick one professional; every "same staff" step copies them. Two steps running at the same time then put one person
--   in two places (THERAPIST_CONFLICT, raw), and a professional who doesn't do one of the steps got THERAPIST_NOT_ELIGIBLE (raw).
--   1. public_create_combo_booking_items: refuses first, with clear codes. COMBO_STAFF_CLASH when a line overlaps an earlier line of the
--      same booking with the same staff (unless the booking allows_overlap); COMBO_STAFF_NOT_ELIGIBLE when the line's own guard finds the
--      staff doesn't do that step. Same rule as comboInheritProblems (src/utils/comboLines.js). Body = 476 + these two checks only.
--      The booking + lines are one statement (481), so a refusal leaves nothing.
--   2. _public_get_bookable_therapists_impl: a combo's default_same_staff components count as selected services, so the professionals
--      list never offers someone the combo would refuse. Body = 472 + one LATERAL (sids) replacing p_service_ids in the two unnest().
--   Unchanged: the line conflict trigger (same-booking lines still count), every grant (CREATE OR REPLACE keeps them; anon keeps EXECUTE
--   on public_create_combo_booking_items and public_get_bookable_therapists; _impl stays service_role only).
-- g2-ok: _public_get_bookable_therapists_impl stays LANGUAGE sql as in 472 (body = 472 + one LATERAL); 0.17 -> 0.22 ms/call on the probe.
--   Moving it to plpgsql + force_custom_plan is the separate change 472 already deferred.
-- Idempotent: CREATE OR REPLACE. Rollback (manual): re-run public_create_combo_booking_items from 476 and _public_get_bookable_therapists_impl from 472.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.public_create_combo_booking_items(p_booking_id uuid, p_items jsonb)
RETURNS SETOF booking_combo_items
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = p_booking_id) THEN
    RAISE EXCEPTION 'public_create_combo_booking_items: booking % not found', p_booking_id;
  END IF;
  IF EXISTS (SELECT 1 FROM public.bookings WHERE id = p_booking_id AND created_by IS NOT NULL) THEN
    RAISE EXCEPTION 'public_create_combo_booking_items: booking % was not created anonymously', p_booking_id;
  END IF;

  -- No replay guard existed: calling this twice for the same booking appended
  -- duplicate lines (booking_combo_items has no unique constraint) and
  -- recomputed base_amount upward each time. Refuse once lines already exist
  -- for this booking, and refuse once it's paid — a paid booking's amount is
  -- settled and must not move under it.
  IF EXISTS (SELECT 1 FROM public.booking_combo_items WHERE booking_id = p_booking_id) THEN
    RAISE EXCEPTION 'public_create_combo_booking_items: booking % already has combo items', p_booking_id;
  END IF;
  IF EXISTS (SELECT 1 FROM public.bookings WHERE id = p_booking_id AND payment_status = 'paid') THEN
    RAISE EXCEPTION 'public_create_combo_booking_items: booking % is already paid', p_booking_id;
  END IF;

  -- ZNLY-547: refuse a staff member hidden from online booking (same condition as public_get_bookable_therapists,
  -- t.show_online = true, migration 472). One set-based check over all items, before any line is written.
  -- An item without a therapist_id ("any staff") is not checked.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) AS item
             JOIN public.therapists t ON t.id = NULLIF(item->>'therapist_id', '')::uuid
             WHERE NOT t.show_online) THEN
    RAISE EXCEPTION 'THERAPIST_NOT_ONLINE: One or more selected staff are not available for online booking.';
  END IF;

  -- ZNLY-582: online customers never pick staff per step, so every line's staff is the one copied from the booking. The same rule as
  -- comboInheritProblems (src/utils/comboLines.js): a copied staff can't take a line overlapping an earlier line of this booking they
  -- are already on (unless the booking allows overlap), and can't take a line whose service they don't do. Refused with a clear code;
  -- the booking is written in the same statement (migration 481), so nothing is half-written. Set-based, before any line is written.
  IF NOT COALESCE((SELECT b.allows_overlap FROM public.bookings b WHERE b.id = p_booking_id), false) AND EXISTS (
    WITH it AS (
      SELECT (item->>'display_order')::int AS ord, NULLIF(item->>'therapist_id', '')::uuid AS tid,
             (item->>'date')::date + (item->>'start_time')::time AS s,
             (item->>'date')::date + (item->>'start_time')::time + s.duration_minutes * interval '1 minute' AS e
      FROM jsonb_array_elements(p_items) AS item
      JOIN public.services s ON s.id = (item->>'service_id')::uuid
    )
    SELECT 1 FROM it a JOIN it b ON b.tid = a.tid AND b.ord < a.ord AND b.s < a.e AND a.s < b.e
  ) THEN
    RAISE EXCEPTION 'COMBO_STAFF_CLASH: Two steps of this combo run at the same time, so they need two staff members.';
  END IF;

  -- Eligibility is judged by the line's own guard (check_therapist_booking_guards, via trg_0_d_combo_item_availability_check), the one
  -- authority for it: its refusal is renamed for a combo line. Any other refusal passes through unchanged.
  BEGIN
    INSERT INTO public.booking_combo_items (
      booking_id, component_id, service_id, therapist_id, room_id,
      display_order, date, start_time, commission_weight, base_share_amount
    )
    SELECT
      p_booking_id,
      NULLIF(item->>'component_id', '')::uuid,
      (item->>'service_id')::uuid,
      NULLIF(item->>'therapist_id', '')::uuid,
      NULLIF(item->>'room_id', '')::uuid,
      (item->>'display_order')::int,
      (item->>'date')::date,
      (item->>'start_time')::time,
      1,
      public.service_price_for_therapist(
        (item->>'service_id')::uuid,
        NULLIF(item->>'therapist_id', '')::uuid
      )
    FROM jsonb_array_elements(p_items) AS item;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'THERAPIST_NOT_ELIGIBLE:%' THEN
      RAISE EXCEPTION 'COMBO_STAFF_NOT_ELIGIBLE: %', split_part(SQLERRM, 'THERAPIST_NOT_ELIGIBLE: ', 2);
    END IF;
    RAISE;
  END;

  UPDATE public.bookings
  SET base_amount = (
    SELECT COALESCE(SUM(base_share_amount), 0)
    FROM public.booking_combo_items
    WHERE booking_id = p_booking_id
  )
  WHERE id = p_booking_id;

  RETURN QUERY
  SELECT * FROM public.booking_combo_items WHERE booking_id = p_booking_id ORDER BY display_order;
END;
$function$;

CREATE OR REPLACE FUNCTION public._public_get_bookable_therapists_impl(
  p_org_slug text,
  p_branch_id uuid,
  p_service_ids uuid[] DEFAULT NULL,
  p_for_group_booking boolean DEFAULT false
)
RETURNS TABLE (
  id                uuid,
  name              text,
  "position"        text,
  photo_url         text,
  rating            numeric,
  experience_years  integer,
  bio               text,
  display_order     integer
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path TO 'public'
AS $$
  SELECT
    t.id,
    CASE WHEN show_sel THEN t.name             ELSE NULL END AS name,
    CASE WHEN show_sel THEN t.position         ELSE NULL END AS "position",
    CASE WHEN show_sel THEN t.photo_url        ELSE NULL END AS photo_url,
    CASE WHEN show_sel THEN t.rating           ELSE NULL END AS rating,
    CASE WHEN show_sel THEN t.experience_years ELSE NULL END AS experience_years,
    CASE WHEN show_sel THEN t.bio              ELSE NULL END AS bio,
    CASE WHEN show_sel THEN t.display_order    ELSE NULL END AS display_order
  FROM public.therapists t
  JOIN public.branches b ON b.id = t.branch_id
  JOIN public.organizations o ON o.id = b.org_id
  CROSS JOIN LATERAL (
    SELECT COALESCE((o.settings->>'show_staff_selection')::boolean, false) AS show_sel
  ) flags
  -- ZNLY-582: a combo's "same staff" components count as selected too: the person picked does those steps, so must be able to.
  CROSS JOIN LATERAL (
    SELECT p_service_ids || ARRAY(SELECT cpc.service_id FROM public.combo_package_components cpc
                                   WHERE cpc.combo_service_id = ANY (p_service_ids) AND cpc.default_same_staff) AS sids
  ) sel
  WHERE o.slug = p_org_slug
    AND o.is_active = true
    AND (flags.show_sel = true OR p_for_group_booking = true)
    -- ZNLY-113: lent staff count too (per-slot rules live in public_check_therapist_bookings_range)
    AND (t.branch_id = p_branch_id OR public._therapist_has_window_into(t.id, p_branch_id))
    AND t.is_active = true
    AND t.is_service_staff = true
    AND t.show_online = true   -- ZNLY-539: per-staff switch, off = not listed online
    -- Eligible for every selected service. A service with no allow-list rows AT THIS BRANCH stays unrestricted here.
    AND (
      p_service_ids IS NULL
      OR cardinality(p_service_ids) = 0
      OR (t.branch_id = p_branch_id AND NOT EXISTS (
        SELECT 1
        FROM unnest(sel.sids) AS sid
        WHERE EXISTS (
          SELECT 1
          FROM public.service_therapists st
          JOIN public.therapists st_t ON st_t.id = st.therapist_id
          WHERE st.service_id = sid AND st_t.branch_id = p_branch_id
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.service_therapists st
          WHERE st.service_id = sid AND st.therapist_id = t.id
        )
      ))
      OR (t.branch_id <> p_branch_id AND NOT EXISTS (   -- visitor: judged on the HOME allow-list, by service name
        SELECT 1 FROM unnest(sel.sids) AS sid WHERE NOT public._visitor_service_ok(t.id, sid)
      ))
    )
  ORDER BY COALESCE(t.display_order, 2147483647), t.name;
$$;

INSERT INTO public.schema_migrations (version, name) VALUES ('482', 'combo-staff-clash') ON CONFLICT (version) DO NOTHING;

COMMIT;
