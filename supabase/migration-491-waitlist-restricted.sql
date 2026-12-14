-- migration-491-waitlist-restricted.sql  (ZNLY-512)
--
-- waitlist_entries (327/399) had no restricted-login guard: a staff login with can_view_customer_details = false read every
-- customer name, phone and note of its branch's waitlist straight from the API (the app only masked them on screen).
-- Same pattern as ZNLY-235 / migration 393, no new rules:
--  * a hidden-details login gets nothing from the base table (RESTRICTIVE SELECT on caller_hides_details(), as notifications);
--  * it reads waitlist_entries_safe (src/lib/restrictedReads.js SAFE_VIEWS): same rows as the base SELECT policies of 399,
--    name/phone masked with mask_person_name / mask_phone_digits, notes hidden (as customers_safe and the app's redactRows);
--  * its writes go through restricted_update_waitlist_entry (UPDATE ... WHERE needs SELECT visibility, as 393's booking RPCs).
--    The RPC never writes back a value the caller could not see: a masked name/phone sent back unchanged keeps the real one (phone: any value holding the mask dot •),
--    and new notes are appended to the hidden ones instead of replacing them. Adding an entry stays a plain INSERT (no RETURNING).
--  * Normal roles (manager, admin, admin_viewer, staff who see details) are unchanged: the new policy is true for them.
--
-- Rollback:
--   DROP POLICY IF EXISTS "Hidden details read waitlist via waitlist_entries_safe" ON public.waitlist_entries;
--   DROP VIEW IF EXISTS public.waitlist_entries_safe;
--   DROP FUNCTION IF EXISTS public.restricted_update_waitlist_entry(uuid, jsonb);
--   DELETE FROM public.schema_migrations WHERE version = '491';
--   (and remove waitlist_entries from SAFE_VIEWS in src/lib/restrictedReads.js first, or restricted logins see an empty waitlist)

BEGIN;

DROP POLICY IF EXISTS "Hidden details read waitlist via waitlist_entries_safe" ON public.waitlist_entries;
CREATE POLICY "Hidden details read waitlist via waitlist_entries_safe" ON public.waitlist_entries AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT public.caller_hides_details()));

-- Definer view: the WHERE is the two permissive SELECT policies of 399, so it never shows a row RLS would hide.
DROP VIEW IF EXISTS public.waitlist_entries_safe;
CREATE VIEW public.waitlist_entries_safe AS
SELECT w.id, w.org_id, w.branch_id, w.customer_id,
  CASE WHEN (SELECT public.caller_hides_details()) THEN public.mask_person_name(w.customer_name) ELSE w.customer_name END AS customer_name,
  CASE WHEN (SELECT public.caller_hides_details()) THEN public.mask_phone_digits(w.customer_phone) ELSE w.customer_phone END AS customer_phone,
  w.service_id, w.preferred_date, w.preferred_time, w.preferred_therapist_id,
  CASE WHEN (SELECT public.caller_hides_details()) THEN NULL ELSE w.notes END AS notes,
  w.status, w.booking_id, w.created_at, w.created_by, w.updated_at, w.removed_at, w.removed_by
FROM public.waitlist_entries w   -- (SELECT caller_hides_details()) is an initplan: once per query, not once per row
WHERE w.branch_id = ANY ((SELECT public.get_user_branch_ids())::uuid[])
   OR ((SELECT public.get_user_role()) IN ('admin'::user_role, 'admin_viewer'::user_role)
       AND EXISTS (SELECT 1 FROM public.branches br WHERE br.id = w.branch_id AND br.org_id = (SELECT public.get_user_org_id())));

-- authenticated gets INSERT/UPDATE/DELETE on a new public relation by default, and a definer view is auto-updatable AS ITS OWNER (RLS bypassed):
-- without this revoke a hidden-details login could DELETE the whole branch waitlist (the base table has no DELETE policy) or flip status/booking_id.
REVOKE ALL ON public.waitlist_entries_safe FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.waitlist_entries_safe TO authenticated;

-- Edit / book-in / remove for a login reading through the view. p_patch keys are column names; a missing key leaves the column.
-- Same row rule as the "Staff can update branch waitlist" policy (399).
CREATE OR REPLACE FUNCTION public.restricted_update_waitlist_entry(p_id uuid, p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp SET plan_cache_mode TO force_custom_plan AS $$
DECLARE
  w public.waitlist_entries;
  hide boolean := public.caller_hides_details();
  v_name text; v_phone text; v_notes text;
BEGIN
  SELECT * INTO w FROM public.waitlist_entries WHERE id = p_id;
  IF auth.uid() IS NULL OR w.id IS NULL OR NOT (
       w.branch_id = ANY ((SELECT public.get_user_branch_ids())::uuid[])
       OR ((SELECT public.get_user_role()) = 'admin'::user_role
           AND EXISTS (SELECT 1 FROM public.branches br WHERE br.id = w.branch_id AND br.org_id = (SELECT public.get_user_org_id())))) THEN
    RAISE EXCEPTION 'Waitlist entry not found' USING ERRCODE = 'P0002';
  END IF;

  v_name := CASE WHEN NOT p_patch ? 'customer_name' THEN w.customer_name
                 WHEN hide AND p_patch->>'customer_name' = public.mask_person_name(w.customer_name) THEN w.customer_name
                 ELSE nullif(btrim(p_patch->>'customer_name'), '') END;
  IF v_name IS NULL THEN RAISE EXCEPTION 'Customer name is required' USING ERRCODE = '22023'; END IF;
  v_phone := CASE WHEN NOT p_patch ? 'customer_phone' THEN w.customer_phone
                  -- an untouched field sends back the masked string it was shown (phoneToSave returns the original); typed digits are a real number
                  WHEN hide AND p_patch->>'customer_phone' LIKE '%•%' THEN w.customer_phone
                  ELSE nullif(p_patch->>'customer_phone', '') END;
  v_notes := CASE WHEN NOT p_patch ? 'notes' OR (hide AND coalesce(btrim(p_patch->>'notes'), '') = '') THEN w.notes
                  WHEN hide THEN concat_ws(E'\n', nullif(w.notes, ''), btrim(p_patch->>'notes'))
                  ELSE nullif(p_patch->>'notes', '') END;

  UPDATE public.waitlist_entries SET
    customer_name = v_name, customer_phone = v_phone, notes = v_notes,
    customer_id = CASE WHEN p_patch ? 'customer_id' THEN (p_patch->>'customer_id')::uuid ELSE customer_id END,
    service_id = CASE WHEN p_patch ? 'service_id' THEN (p_patch->>'service_id')::uuid ELSE service_id END,
    preferred_date = CASE WHEN p_patch ? 'preferred_date' THEN (p_patch->>'preferred_date')::date ELSE preferred_date END,
    preferred_time = CASE WHEN p_patch ? 'preferred_time' THEN (p_patch->>'preferred_time')::time ELSE preferred_time END,
    preferred_therapist_id = CASE WHEN p_patch ? 'preferred_therapist_id' THEN (p_patch->>'preferred_therapist_id')::uuid ELSE preferred_therapist_id END,
    booking_id = CASE WHEN p_patch ? 'booking_id' THEN (p_patch->>'booking_id')::uuid ELSE booking_id END,
    status = coalesce(p_patch->>'status', status),
    removed_at = CASE WHEN p_patch->>'status' = 'removed' THEN now() ELSE removed_at END,
    removed_by = CASE WHEN p_patch->>'status' = 'removed' THEN auth.uid() ELSE removed_by END
  WHERE id = p_id;
  RETURN jsonb_build_object('id', p_id, 'status', coalesce(p_patch->>'status', w.status));
END $$;
REVOKE ALL ON FUNCTION public.restricted_update_waitlist_entry(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restricted_update_waitlist_entry(uuid, jsonb) TO authenticated;

-- The calendar's waitlist badge: get_calendar_screen is SECURITY INVOKER and counted waitlist_entries, which the RESTRICTIVE policy
-- above now hides from a hidden-details login, so its badge fell to 0 while people were waiting (caught by znly-495-calendar T495k-3).
-- It counts the same rows through waitlist_entries_safe instead (same branch/org rule, count only, no name or phone). Body = migration 479
-- verbatim except that one FROM.
CREATE OR REPLACE FUNCTION public.get_calendar_screen(p_branch_id uuid, p_from date, p_to date, p_light boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan' AS $$
DECLARE
  v_restricted boolean := public._screen_restricted();
  v_hides_prices boolean := public.caller_hides_prices();
  v_rows jsonb;
  v_cids uuid[];
  v_notes jsonb;
  v_first jsonb;
  v_out jsonb;
  -- ZNLY-526: previous due per booking (rule in the header). v_mask_contact = the client's !vis.canViewCustomerDetails (resolveVisibility).
  v_prev jsonb;
  v_mask_contact boolean := coalesce((SELECT u.role NOT IN ('manager', 'admin') AND u.can_view_customer_details = false FROM users u WHERE u.id = auth.uid()), false);
  v_multi boolean;
BEGIN
  -- bookings of the visible range, not Cancelled / No Show, in the shape of the old select (embeds included)
  WITH b AS (
    SELECT * FROM public._screen_bookings(p_branch_id, p_from, p_to) x WHERE x.status NOT IN ('Cancelled', 'No Show')
  ), pay AS (
    SELECT x.booking_id, x.amount, x.payment_mode, x.created_at, x.id FROM payments x WHERE NOT v_restricted AND NOT v_hides_prices AND x.booking_id IN (SELECT id FROM b)
    UNION ALL
    SELECT x.booking_id, x.amount, x.payment_mode, x.created_at, x.id FROM payments_safe x WHERE v_restricted AND NOT v_hides_prices AND x.booking_id IN (SELECT id FROM b)
  ), ref AS (
    SELECT x.booking_id, x.amount, x.created_at, x.id FROM payment_refunds x WHERE NOT v_restricted AND NOT v_hides_prices AND x.booking_id IN (SELECT id FROM b)
    UNION ALL
    SELECT x.booking_id, x.amount, x.created_at, x.id FROM payment_refunds_safe x WHERE v_restricted AND NOT v_hides_prices AND x.booking_id IN (SELECT id FROM b)
  )
  SELECT coalesce(jsonb_agg(
    (jsonb_build_object(
      'id', r.id, 'booking_number', r.booking_number, 'customer_id', r.customer_id, 'customer_name', r.customer_name, 'is_walk_in', r.is_walk_in, 'walk_in_label', r.walk_in_label,
      'customer_phone', r.customer_phone, 'status', r.status, 'payment_status', r.payment_status, 'date', r.date, 'start_time', r.start_time, 'end_time', r.end_time,
      'start_datetime', r.start_datetime, 'end_datetime', r.end_datetime, 'created_at', r.created_at, 'created_by', r.created_by,
      'therapist_id', r.therapist_id, 'room_id', r.room_id, 'service_id', r.service_id, 'visit_id', r.visit_id, 'booking_group_id', r.booking_group_id,
      'base_amount', r.base_amount, 'discount_amount', r.discount_amount, 'final_amount', r.final_amount, 'special_requests', r.special_requests, 'referred_by', r.referred_by,
      'service', (SELECT jsonb_build_object('name', s.name, 'duration_minutes', s.duration_minutes, 'requires_therapist', s.requires_therapist, 'is_couple', s.is_couple, 'category', s.category) FROM services s WHERE s.id = r.service_id),
      'therapist', (SELECT jsonb_build_object('id', t.id, 'name', t.name) FROM therapists t WHERE t.id = r.therapist_id),
      'room', (SELECT jsonb_build_object('id', rm.id, 'name', rm.name) FROM rooms rm WHERE rm.id = r.room_id),
      'creator', (SELECT jsonb_build_object('full_name', u.full_name) FROM users u WHERE u.id = r.created_by),
      'booking_therapists', coalesce((SELECT jsonb_agg(jsonb_build_object('therapist_id', bt.therapist_id, 'start_time', bt.start_time, 'end_time', bt.end_time, 'room_id', bt.room_id,
           'therapist', (SELECT jsonb_build_object('id', t2.id, 'name', t2.name) FROM therapists t2 WHERE t2.id = bt.therapist_id),
           'room', (SELECT jsonb_build_object('id', r2.id, 'name', r2.name) FROM rooms r2 WHERE r2.id = bt.room_id)) ORDER BY bt.start_time, bt.therapist_id)
         FROM booking_therapists bt WHERE bt.booking_id = r.id), '[]'::jsonb),
      'booking_combo_items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', ci.id, 'service_id', ci.service_id, 'therapist_id', ci.therapist_id, 'room_id', ci.room_id, 'start_time', ci.start_time,
           'end_time', ci.end_time, 'display_order', ci.display_order,
           'service', (SELECT jsonb_build_object('name', s3.name, 'duration_minutes', s3.duration_minutes, 'category', s3.category) FROM services s3 WHERE s3.id = ci.service_id),
           'therapist', (SELECT jsonb_build_object('id', t3.id, 'name', t3.name) FROM therapists t3 WHERE t3.id = ci.therapist_id)) ORDER BY ci.display_order, ci.id)
         FROM booking_combo_items ci WHERE ci.booking_id = r.id), '[]'::jsonb),
      'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('amount', a.amount, 'payment_mode', a.payment_mode) ORDER BY a.created_at, a.id) FROM pay a WHERE a.booking_id = r.id), '[]'::jsonb),
      'payment_refunds', coalesce((SELECT jsonb_agg(jsonb_build_object('amount', f.amount) ORDER BY f.created_at, f.id) FROM ref f WHERE f.booking_id = r.id), '[]'::jsonb)
    ) - CASE WHEN v_hides_prices THEN ARRAY['base_amount', 'discount_amount', 'final_amount', 'payments', 'payment_refunds'] ELSE ARRAY[]::text[] END)
    ORDER BY r.start_time, r.id), '[]'::jsonb),
    coalesce(array_agg(DISTINCT r.customer_id) FILTER (WHERE r.customer_id IS NOT NULL), '{}')
  INTO v_rows, v_cids
  FROM b r;

  -- customers.notes of the customers in range (trimmed, non-empty); the masked view for a restricted login
  SELECT coalesce(jsonb_object_agg(n.id, n.note), '{}'::jsonb) INTO v_notes FROM (
    SELECT c.id, regexp_replace(c.notes, '^\s+|\s+$', '', 'g') AS note FROM customers c WHERE NOT v_restricted AND c.id = ANY (v_cids) AND coalesce(btrim(c.notes), '') <> ''
    UNION ALL
    SELECT c.id, regexp_replace(c.notes, '^\s+|\s+$', '', 'g') FROM customers_safe c WHERE v_restricted AND c.id = ANY (v_cids) AND coalesce(btrim(c.notes), '') <> ''
  ) n;

  -- each customer's first non-Cancelled booking up to the end of the range (the "New" tag): (date, start_time, id) order, as the old query
  SELECT coalesce(jsonb_object_agg(f.customer_id, f.id), '{}'::jsonb) INTO v_first FROM (
    SELECT DISTINCT ON (x.customer_id) x.customer_id, x.id FROM (
      SELECT b.customer_id, b.id, b.date, b.start_time FROM bookings b WHERE NOT v_restricted AND b.customer_id = ANY (v_cids) AND b.status <> 'Cancelled' AND b.date <= p_to
      UNION ALL
      SELECT b.customer_id, b.id, b.date, b.start_time FROM bookings_safe b WHERE v_restricted AND b.customer_id = ANY (v_cids) AND b.status <> 'Cancelled' AND b.date <= p_to
    ) x ORDER BY x.customer_id, x.date, x.start_time, x.id
  ) f;

  -- ZNLY-526: previous due for every returned booking (rule in the header), from the rows the client receives. Fail-open: any error -> null (the client then
  -- shows no figure, as its old lookup did on error).
  BEGIN
    v_multi := coalesce((SELECT o.multi_service_bookings = true FROM branches br JOIN organizations o ON o.id = br.org_id WHERE br.id = p_branch_id), false);
    WITH k AS (
      SELECT (e->>'id')::uuid AS id, (e->>'customer_id')::uuid AS cid, (e->>'date')::date AS d, (e->>'visit_id')::uuid AS vid, (e->>'booking_group_id')::uuid AS gid,
             CASE WHEN v_mask_contact THEN public.mask_person_name(e->>'customer_name') ELSE e->>'customer_name' END AS nm,
             CASE WHEN v_mask_contact THEN public.normalize_phone_e164(public.mask_phone_digits(e->>'customer_phone')) ELSE public.normalize_phone_e164(e->>'customer_phone') END AS ph
      FROM jsonb_array_elements(v_rows) e
    ), keyed AS (
      SELECT k.*, (k.cid IS NULL) AS by_phone FROM k WHERE k.cid IS NOT NULL OR length(k.ph) >= 11
    ), c0 AS (
      SELECT o.id, o.customer_id, o.customer_name, o.date, o.visit_id, o.booking_group_id, o.customer_phone, o.final_amount
      FROM (
        SELECT x.id, x.branch_id, x.status, x.customer_id, x.customer_name, x.customer_phone, x.date, x.visit_id, x.booking_group_id, x.final_amount FROM bookings x WHERE NOT v_restricted
        UNION ALL
        SELECT x.id, x.branch_id, x.status, x.customer_id, x.customer_name, x.customer_phone, x.date, x.visit_id, x.booking_group_id, x.final_amount FROM bookings_safe x WHERE v_restricted
      ) o
      WHERE o.branch_id = p_branch_id AND o.status IN ('In-Progress', 'Completed')
        AND (o.customer_id IN (SELECT keyed.cid FROM keyed WHERE NOT keyed.by_phone) OR o.customer_phone IN (SELECT keyed.ph FROM keyed WHERE keyed.by_phone))
    ), mv AS (
      -- ZNLY-575: payments and refunds of the candidates summed in ONE pass each (was a correlated sub-select per candidate, and the *_safe views
      -- re-ran caller_visible_booking_ids() for each one: 2 s for a restricted week). Same sums, same tables / views, same RLS.
      SELECT p.booking_id, round(p.amount * 100) AS p FROM payments p WHERE NOT v_restricted AND p.booking_id IN (SELECT c0.id FROM c0)
      UNION ALL
      SELECT p.booking_id, round(p.amount * 100) FROM payments_safe p WHERE v_restricted AND p.booking_id IN (SELECT c0.id FROM c0)
      UNION ALL
      SELECT f.booking_id, -round(f.amount * 100) FROM payment_refunds f WHERE NOT v_restricted AND f.booking_id IN (SELECT c0.id FROM c0)
      UNION ALL
      SELECT f.booking_id, -round(f.amount * 100) FROM payment_refunds_safe f WHERE v_restricted AND f.booking_id IN (SELECT c0.id FROM c0)
    ), paid AS (
      SELECT mv.booking_id, sum(mv.p) AS net FROM mv GROUP BY mv.booking_id
    ), cand AS (
      SELECT o.id, o.customer_id, o.customer_name, o.date, o.visit_id, o.booking_group_id, public.normalize_phone_e164(o.customer_phone) AS ph,
             round(coalesce(o.final_amount, 0) * 100) AS price_p,
             greatest(coalesce(pd.net, 0), 0) AS paid_p
      FROM c0 o LEFT JOIN paid pd ON pd.booking_id = o.id
    ), due AS (
      SELECT c.*, c.price_p - c.paid_p AS due_p FROM cand c WHERE c.price_p - c.paid_p > 0
    ), per AS (
      SELECT b.id, count(*) AS n, sum(o.due_p) AS due_p
      FROM keyed b JOIN due o ON o.id <> b.id
        AND (CASE WHEN NOT b.by_phone THEN o.customer_id = b.cid ELSE o.customer_id IS NULL AND o.ph = b.ph END)
        AND NOT (CASE WHEN v_multi THEN coalesce(b.vid IS NOT NULL AND o.visit_id = b.vid, false)
                      ELSE o.paid_p = 0 AND (CASE WHEN b.gid IS NOT NULL THEN coalesce(o.booking_group_id = b.gid, false)
                                                  ELSE o.customer_name IS NOT DISTINCT FROM b.nm AND o.date = b.d END) END)
      GROUP BY b.id
    )
    SELECT coalesce(jsonb_object_agg(per.id, jsonb_build_object('count', per.n, 'amount', round(per.due_p / 100.0, 2))), '{}'::jsonb) INTO v_prev FROM per;
  EXCEPTION WHEN OTHERS THEN
    v_prev := NULL;
  END;

  IF p_light THEN
    RETURN jsonb_build_object('bookings', v_rows, 'customer_notes', v_notes, 'first_booking', v_first, 'previous_due', v_prev);
  END IF;

  v_out := jsonb_build_object(
    'bookings', v_rows, 'customer_notes', v_notes, 'first_booking', v_first, 'previous_due', v_prev,
    'branch', (SELECT jsonb_build_object('open_time', br.open_time, 'close_time', br.close_time, 'timezone', br.timezone) FROM branches br WHERE br.id = p_branch_id),
    'therapists', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'gender', t.gender, 'specialties', t.specialties, 'position', t.position,
        'is_service_staff', t.is_service_staff, 'display_order', t.display_order) ORDER BY t.display_order, t.name)
      FROM therapists t WHERE t.branch_id = p_branch_id AND t.is_active), '[]'::jsonb),
    'rooms', coalesce((SELECT jsonb_agg(jsonb_build_object('id', rm.id, 'name', rm.name, 'is_active', rm.is_active, 'display_order', rm.display_order, 'amenities', rm.amenities,
        'floor', rm.floor, 'capacity', rm.capacity) ORDER BY rm.display_order, rm.name)
      FROM rooms rm WHERE rm.branch_id = p_branch_id AND rm.is_active), '[]'::jsonb),
    'checked_out', coalesce((SELECT jsonb_agg(jsonb_build_object('therapist_id', a.therapist_id, 'date', a.date, 'check_out_time', a.check_out_time))
      FROM therapist_attendance a WHERE a.branch_id = p_branch_id AND a.date >= p_from AND a.date <= p_to AND a.check_out_time IS NOT NULL), '[]'::jsonb),
    -- the three staff_transfers reads behind the transfer layer, as fetchCalendarTransferRows
    'transfers_out', coalesce((SELECT jsonb_agg(row_to_json_tr ORDER BY (row_to_json_tr->>'effective_date'), (row_to_json_tr->>'start_time')) FROM (
        SELECT jsonb_build_object('id', st.id, 'therapist_id', st.therapist_id, 'revert_at', st.revert_at, 'effective_date', st.effective_date, 'start_time', st.start_time,
          'from_display_order', st.from_display_order, 'reverted', st.reverted, 'reverted_at', st.reverted_at,
          'toBranch', (SELECT jsonb_build_object('name', b1.name) FROM branches b1 WHERE b1.id = st.to_branch_id),
          'fromBranch', (SELECT jsonb_build_object('name', b2.name) FROM branches b2 WHERE b2.id = st.from_branch_id),
          'therapist', (SELECT jsonb_build_object('id', t.id, 'name', t.name, 'gender', t.gender, 'specialties', t.specialties, 'position', t.position, 'is_service_staff', t.is_service_staff,
                          'display_order', t.display_order, 'branch_id', t.branch_id) FROM therapists t WHERE t.id = st.therapist_id)) AS row_to_json_tr
        FROM staff_transfers st
        WHERE st.from_branch_id = p_branch_id AND st.applied AND NOT st.is_permanent AND NOT st.is_return_leg AND st.revert_at IS NOT NULL
          AND (NOT st.reverted OR (st.effective_date >= p_from AND st.effective_date <= p_to))) q), '[]'::jsonb),
    'transfers_in', coalesce((SELECT jsonb_agg(row_to_json_tr ORDER BY (row_to_json_tr->>'effective_date'), (row_to_json_tr->>'start_time')) FROM (
        SELECT jsonb_build_object('id', st.id, 'therapist_id', st.therapist_id, 'revert_at', st.revert_at, 'effective_date', st.effective_date, 'start_time', st.start_time,
          'from_display_order', st.from_display_order, 'reverted', st.reverted, 'reverted_at', st.reverted_at,
          'toBranch', (SELECT jsonb_build_object('name', b1.name) FROM branches b1 WHERE b1.id = st.to_branch_id),
          'fromBranch', (SELECT jsonb_build_object('name', b2.name) FROM branches b2 WHERE b2.id = st.from_branch_id),
          'therapist', (SELECT jsonb_build_object('id', t.id, 'name', t.name, 'gender', t.gender, 'specialties', t.specialties, 'position', t.position, 'is_service_staff', t.is_service_staff,
                          'display_order', t.display_order, 'branch_id', t.branch_id) FROM therapists t WHERE t.id = st.therapist_id)) AS row_to_json_tr
        FROM staff_transfers st
        WHERE st.to_branch_id = p_branch_id AND st.applied AND NOT st.is_permanent AND NOT st.is_return_leg AND st.revert_at IS NOT NULL
          AND (NOT st.reverted OR (st.effective_date >= p_from AND st.effective_date <= p_to))) q), '[]'::jsonb),
    'transfers_scheduled', coalesce((SELECT jsonb_agg(jsonb_build_object('id', st.id, 'therapist_id', st.therapist_id, 'effective_date', st.effective_date, 'start_time', st.start_time,
          'revert_at', st.revert_at, 'is_permanent', st.is_permanent,
          'toBranch', (SELECT jsonb_build_object('name', b1.name) FROM branches b1 WHERE b1.id = st.to_branch_id),
          'fromBranch', (SELECT jsonb_build_object('name', b2.name) FROM branches b2 WHERE b2.id = st.from_branch_id)) ORDER BY st.effective_date, st.start_time)
      FROM staff_transfers st WHERE st.from_branch_id = p_branch_id AND NOT st.applied AND st.effective_date >= p_from AND st.effective_date <= p_to), '[]'::jsonb),
    -- fetchTransferOccurrences' rows
    'transfer_occurrence_rows', coalesce((SELECT jsonb_agg(jsonb_build_object('therapist_id', st.therapist_id, 'from_branch_id', st.from_branch_id, 'to_branch_id', st.to_branch_id,
          'effective_date', st.effective_date, 'start_time', st.start_time, 'revert_at', st.revert_at, 'reverted', st.reverted, 'reverted_at', st.reverted_at,
          'fromBranch', (SELECT jsonb_build_object('name', b2.name) FROM branches b2 WHERE b2.id = st.from_branch_id),
          'toBranch', (SELECT jsonb_build_object('name', b1.name) FROM branches b1 WHERE b1.id = st.to_branch_id)))
      FROM staff_transfers st WHERE (st.from_branch_id = p_branch_id OR st.to_branch_id = p_branch_id) AND st.applied AND NOT st.is_permanent AND NOT st.is_return_leg
        AND st.revert_at IS NOT NULL AND st.effective_date <= p_to), '[]'::jsonb),
    -- manual blocks of the range (fetchBlocksForRange) + their series exceptions
    'blocks', coalesce((SELECT jsonb_agg(to_jsonb(mb)) FROM manual_blocks mb WHERE mb.branch_id = p_branch_id AND NOT mb.is_cancelled AND mb.block_date <= p_to
        AND (mb.recurrence_freq IS NOT NULL OR mb.block_date >= p_from)), '[]'::jsonb),
    'block_exceptions', coalesce((SELECT jsonb_agg(jsonb_build_object('series_id', e.series_id, 'exception_date', e.exception_date)) FROM manual_block_exceptions e
        WHERE e.series_id IN (SELECT mb.series_id FROM manual_blocks mb WHERE mb.branch_id = p_branch_id AND NOT mb.is_cancelled AND mb.block_date <= p_to
          AND (mb.recurrence_freq IS NOT NULL OR mb.block_date >= p_from) AND mb.series_id IS NOT NULL)), '[]'::jsonb),
    -- fetchAttendance for the first visible day: the branch's active staff + that day's attendance rows (not branch-scoped, as before)
    'attendance_staff', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'is_service_staff', t.is_service_staff, 'position', t.position) ORDER BY t.name)
      FROM therapists t WHERE t.branch_id = p_branch_id AND t.is_active), '[]'::jsonb),
    'attendance', coalesce((SELECT jsonb_agg(jsonb_build_object('therapist_id', a.therapist_id, 'status', a.status, 'check_in_time', a.check_in_time, 'check_out_time', a.check_out_time,
        'notes', a.notes, 'off_start', a.off_start, 'off_end', a.off_end, 'worked_at_branch_id', a.worked_at_branch_id))
      FROM therapist_attendance a WHERE a.date = p_from), '[]'::jsonb),
    'shifts', coalesce((SELECT jsonb_agg(to_jsonb(s)) FROM public.therapist_shifts_for_range(p_branch_id, p_from, p_to) s), '[]'::jsonb),
    -- the waitlist: a COUNT only, never a row
    'waitlist_count', (SELECT count(*) FROM waitlist_entries_safe w WHERE w.branch_id = p_branch_id AND w.status = 'waiting')
  );
  RETURN v_out;
END;
$$;

REVOKE ALL ON FUNCTION public.get_calendar_screen(uuid, date, date, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_calendar_screen(uuid, date, date, boolean) TO authenticated;

INSERT INTO public.schema_migrations (version, name) VALUES ('491', 'waitlist-restricted')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
