-- Migration 463: get_calendar_screen: the Calendar's first paint in ONE request (ZNLY-495, ADR section 2.1).
--
-- Before: branch hours, therapists, rooms, check-outs, bookings (+ embeds), the three staff_transfers reads, transfer occurrences, manual blocks (+ exceptions),
-- attendance (+ the branch therapists again), the shifts RPC, customer notes and the "is this a new customer" history = about 20 requests.
-- This function returns the RAW rows of all of those in the exact shape the old PostgREST reads had, in one call; the browser keeps every transform (transfer
-- windows, block recurrence, attendance merge, the New tag...) so no rule is ported or duplicated. Only the previous-due hover figure stays a client lookup.
--   p_light = true (refresh after a booking change): only { bookings, customer_notes, first_booking }.
-- Waitlist: ONLY waitlist_count. No waitlist row (customer name / phone, no restricted guard) is read or returned (ADR 1.3). WaitlistPanel loads its own list.
-- Restricted logins (own-only, hidden details, hidden prices): bookings, payments, refunds and customers come from the *_safe views via _screen_restricted(); for a
-- no-prices login the amount keys and payment / refund arrays are left out of the rows entirely (as the old select did). booking_combo_items.base_share_amount is
-- never selected. manual_blocks / staff_transfers are read exactly as before (same RLS).
--
-- Also here: _screen_bookings (migration 457) gains start_datetime / end_datetime (the calendar draws from them). A function's return type cannot change with
-- CREATE OR REPLACE, so it is dropped and recreated (no dependent object: function bodies are not dependencies); get_bookings_screen (plpgsql) is unaffected.
-- plpgsql + SET plan_cache_mode = force_custom_plan, as migration 462 (a generic plan is minutes slower on big data).
-- SECURITY INVOKER, search_path pinned, no table / policy / role change. Idempotent.
-- Reversible: DROP FUNCTION public.get_calendar_screen(uuid, date, date, boolean); then re-run migration 457's CREATE OR REPLACE of _screen_bookings (drop first).
BEGIN;

DROP FUNCTION IF EXISTS public._screen_bookings(uuid, date, date);
CREATE FUNCTION public._screen_bookings(p_branch_id uuid, p_from date, p_to date)
RETURNS TABLE (
  id uuid, booking_number text, branch_id uuid, room_id uuid, service_id uuid, therapist_id uuid, customer_id uuid,
  customer_name text, customer_email text, customer_phone text, companion_name text, companion_phone text,
  date date, start_time time, end_time time, start_datetime timestamptz, end_datetime timestamptz,
  status booking_status, special_requests text, referred_by text,
  payment_status text, base_amount numeric, discount_amount numeric, final_amount numeric,
  is_locked boolean, booking_group_id uuid, created_by uuid, created_at timestamptz, due_holder_name text,
  referral_source text, referral_source_detail text, cancellation_reason text, gender_preference text,
  acknowledged_at timestamptz, acknowledged_by uuid, is_walk_in boolean, walk_in_label text, visit_id uuid
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public' AS $$
  SELECT b.id, b.booking_number, b.branch_id, b.room_id, b.service_id, b.therapist_id, b.customer_id,
         b.customer_name, b.customer_email, b.customer_phone, b.companion_name, b.companion_phone,
         b.date, b.start_time, b.end_time, b.start_datetime, b.end_datetime, b.status, b.special_requests, b.referred_by,
         b.payment_status, b.base_amount, b.discount_amount, b.final_amount,
         b.is_locked, b.booking_group_id, b.created_by, b.created_at, b.due_holder_name,
         b.referral_source, b.referral_source_detail, b.cancellation_reason, b.gender_preference,
         b.acknowledged_at, b.acknowledged_by, b.is_walk_in, b.walk_in_label, b.visit_id
  FROM bookings b
  WHERE NOT (SELECT public._screen_restricted()) AND b.date >= p_from AND b.date <= p_to AND (p_branch_id IS NULL OR b.branch_id = p_branch_id)
  UNION ALL
  SELECT b.id, b.booking_number, b.branch_id, b.room_id, b.service_id, b.therapist_id, b.customer_id,
         b.customer_name, b.customer_email, b.customer_phone, b.companion_name, b.companion_phone,
         b.date, b.start_time, b.end_time, b.start_datetime, b.end_datetime, b.status, b.special_requests, b.referred_by,
         b.payment_status, b.base_amount, b.discount_amount, b.final_amount,
         b.is_locked, b.booking_group_id, b.created_by, b.created_at, b.due_holder_name,
         b.referral_source, b.referral_source_detail, b.cancellation_reason, b.gender_preference,
         b.acknowledged_at, b.acknowledged_by, b.is_walk_in, b.walk_in_label, b.visit_id
  FROM bookings_safe b
  WHERE (SELECT public._screen_restricted()) AND b.date >= p_from AND b.date <= p_to AND (p_branch_id IS NULL OR b.branch_id = p_branch_id);
$$;
REVOKE ALL ON FUNCTION public._screen_bookings(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._screen_bookings(uuid, date, date) TO authenticated;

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

  IF p_light THEN
    RETURN jsonb_build_object('bookings', v_rows, 'customer_notes', v_notes, 'first_booking', v_first);
  END IF;

  v_out := jsonb_build_object(
    'bookings', v_rows, 'customer_notes', v_notes, 'first_booking', v_first,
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
    'waitlist_count', (SELECT count(*) FROM waitlist_entries w WHERE w.branch_id = p_branch_id AND w.status = 'waiting')
  );
  RETURN v_out;
END;
$$;

REVOKE ALL ON FUNCTION public.get_calendar_screen(uuid, date, date, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_calendar_screen(uuid, date, date, boolean) TO authenticated;

INSERT INTO public.schema_migrations (version, name)
VALUES ('463', 'calendar-screen')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
