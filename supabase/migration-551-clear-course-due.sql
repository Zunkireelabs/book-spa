-- Migration 551: fitness studios, Part 1 PR 6 -- clear what someone still owes when they leave a full course.
-- What a pack owes = final_amount - paid_amount - due_cleared. The sale, its price and every payment stay as they are, so Sales of past days does not change.
-- Replaced functions start from their newest definition: course_leave, get_class (549), class_pack_collect (548), _rmo_rows (372).
-- g2-ok: _rmo_rows is a SQL function as in 372 (one sum changes); the others are plpgsql + force_custom_plan.
-- Applied: stage <pending> / prod <pending>.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- Set only by course_leave. 0 for every other package, so their numbers do not change.
ALTER TABLE public.packages ADD COLUMN IF NOT EXISTS due_cleared numeric(10,2) NOT NULL DEFAULT 0 CHECK (due_cleared >= 0);

-- Frees someone's later classes. Their classes stay used, and NO money moves: a refund is between the studio and the customer.
-- p_clear_due: what they still owe is written off, with an audit row. It is not a payment.
DROP FUNCTION IF EXISTS public.course_leave(uuid, text);
CREATE OR REPLACE FUNCTION public.course_leave(p_package uuid, p_reason text DEFAULT NULL, p_clear_due boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  pk public.packages%ROWTYPE;
  v_new public.packages%ROWTYPE;
  v_cleared numeric := 0;
  v_spots uuid[];
  v_sessions uuid[];
  v_dates date[];
  x record;
  v_n int;
BEGIN
  SELECT * INTO pk FROM public.packages WHERE id = p_package AND course_id IS NOT NULL;
  IF NOT FOUND OR public._can_manage_branch((SELECT branch_id FROM public.class_courses WHERE id = pk.course_id)) IS NOT TRUE THEN
    RAISE EXCEPTION 'NOT_ALLOWED: Only a manager or admin of this location can take someone off a full course.' USING ERRCODE = 'PT403';
  END IF;

  -- every later spot on this place, make-up classes included
  SELECT array_agg(b.id), array_agg(c.id), array_agg(c.date) INTO v_spots, v_sessions, v_dates
    FROM public.package_redemptions r JOIN public.bookings b ON b.id = r.booking_id JOIN public.class_sessions c ON c.id = b.class_session_id
   WHERE r.package_id = pk.id AND b.status NOT IN ('Cancelled', 'No Show') AND c.status = 'open' AND c.start_datetime > now();
  FOR x IN SELECT branch_id, array_agg(date) AS dates FROM public.class_sessions WHERE id = ANY (v_sessions) GROUP BY branch_id ORDER BY branch_id LOOP
    PERFORM public._class_lock(x.branch_id, x.dates);
  END LOOP;
  PERFORM 1 FROM public.class_sessions WHERE id = ANY (v_sessions) ORDER BY id FOR UPDATE;
  PERFORM 1 FROM public.bookings WHERE id = ANY (v_spots) ORDER BY id FOR UPDATE;
  SELECT * INTO pk FROM public.packages WHERE id = pk.id FOR UPDATE;
  IF pk.course_left_at IS NOT NULL THEN RETURN jsonb_build_object('success', true, 'changed', false, 'freed', 0, 'cleared', 0); END IF;
  IF EXISTS (SELECT 1 FROM public.package_redemptions r JOIN public.bookings b ON b.id = r.booking_id JOIN public.class_sessions c ON c.id = b.class_session_id
              WHERE r.package_id = pk.id AND b.status NOT IN ('Cancelled', 'No Show') AND c.status = 'open' AND c.start_datetime > now()
                AND (b.id = ANY (v_spots) AND c.date = ANY (v_dates)) IS NOT TRUE) THEN
    RAISE EXCEPTION 'CLASS_MOVED: Their classes just changed. Try again.';
  END IF;

  PERFORM set_config('app.class_write', 'on', true);
  UPDATE public.bookings b SET status = 'Cancelled', cancellation_reason = COALESCE(NULLIF(btrim(p_reason), ''), 'Left the course')
    FROM public.class_sessions c
   WHERE b.id = ANY (v_spots) AND c.id = b.class_session_id AND b.status NOT IN ('Cancelled', 'No Show') AND c.status = 'open' AND c.start_datetime > now();
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM set_config('app.class_write', 'off', true);
  IF p_clear_due THEN v_cleared := GREATEST(pk.final_amount - pk.paid_amount - pk.due_cleared, 0); END IF;
  UPDATE public.packages SET course_left_at = now(), due_cleared = due_cleared + v_cleared WHERE id = pk.id RETURNING * INTO v_new;
  IF v_cleared > 0 THEN
    INSERT INTO public.audit_logs (branch_id, table_name, record_id, action_type, old_data, new_data, changed_by, reason)
    VALUES (pk.branch_id, 'packages', pk.id, 'ADMIN_CORRECTION', to_jsonb(pk), to_jsonb(v_new), auth.uid(), COALESCE(NULLIF(btrim(p_reason), ''), 'Left the course: what was still owed is cleared'));
  END IF;
  RETURN jsonb_build_object('success', true, 'changed', true, 'freed', v_n, 'cleared', CASE WHEN public.caller_hides_prices() THEN NULL ELSE v_cleared END);
END $f$;
REVOKE ALL ON FUNCTION public.course_leave(uuid, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.course_leave(uuid, text, boolean) TO authenticated;

-- One class with its people and waitlist (549). course_due is also known for someone whose missed class was made up: they can leave from there too.
CREATE OR REPLACE FUNCTION public.get_class(p_session uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  c public.class_sessions%ROWTYPE;
  v_class jsonb;
  v_hide boolean := public.caller_hides_details();
  v_no_price boolean := public.caller_hides_prices();
  v_course jsonb;
BEGIN
  SELECT * INTO c FROM public.class_sessions WHERE id = p_session;
  IF FOUND THEN
    SELECT x INTO v_class FROM jsonb_array_elements(public.get_class_sessions(c.branch_id, c.date, c.date)) x WHERE x->>'id' = p_session::text;
  END IF;
  IF v_class IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED: You cannot see this class.' USING ERRCODE = 'PT403'; END IF;
  IF c.course_id IS NOT NULL THEN
    SELECT jsonb_build_object('id', co.id, 'name', co.name, 'allow_makeups', co.allow_makeups,
        'price', CASE WHEN v_no_price THEN NULL ELSE co.price END,
        'total', (SELECT count(*) FROM public.class_sessions WHERE course_id = co.id AND makes_up IS NULL),
        'left', cardinality(public._course_left(co.id, c.id)),
        'ends_on', (SELECT max(date) FROM public.class_sessions WHERE course_id = co.id AND status <> 'cancelled'),
        'made_up_on', (SELECT date FROM public.class_sessions WHERE makes_up = c.id),
        'extend_on', CASE WHEN c.status = 'cancelled' THEN public._course_extend_date(c) END)
      INTO v_course FROM public.class_courses co WHERE co.id = c.course_id;
  END IF;
  RETURN v_class || jsonb_build_object(
    'course', v_course,
    'weekdays', (SELECT array_agg(DISTINCT s.weekday ORDER BY s.weekday) FROM public.class_schedules s JOIN public.class_schedules mine ON mine.series_id = s.series_id
                  WHERE mine.id = c.schedule_id AND (s.ends_on IS NULL OR s.ends_on >= c.date)),
    'branch_id', c.branch_id, 'day_closed', public._class_day_closed(c.branch_id, c.date),
    'people', COALESCE((SELECT jsonb_agg(jsonb_build_object(
        'booking_id', b.id, 'booking_number', b.booking_number, 'customer_id', b.customer_id,
        'name', CASE WHEN v_hide THEN public.mask_person_name(b.customer_name) ELSE b.customer_name END,
        'phone', CASE WHEN v_hide THEN public.mask_phone_digits(b.customer_phone) ELSE b.customer_phone END,
        'email', CASE WHEN v_hide THEN NULL ELSE b.customer_email END,
        'is_walk_in', b.is_walk_in, 'status', b.status, 'reason', b.cancellation_reason, 'payment_status', b.payment_status,
        'added_after_start', b.created_at >= c.start_datetime,
        'price', CASE WHEN v_no_price THEN NULL ELSE b.final_amount END,
        'paid', CASE WHEN v_no_price THEN NULL ELSE m.paid END,
        'refunded', CASE WHEN v_no_price THEN NULL ELSE m.refunded END,
        'paid_with', CASE WHEN NOT v_no_price THEN (SELECT jsonb_agg(jsonb_build_object('mode', t.payment_mode, 'amount', t.amount) ORDER BY t.created_at, t.id) FROM public.payments t WHERE t.booking_id = b.id) END,
        'pack', k.name, 'package_id', COALESCE(k.id, mk.package_id), 'course_pack', k.course_id IS NOT NULL, 'course_left', COALESCE(k.course_left_at, mk.course_left_at) IS NOT NULL,
        'course_due', CASE WHEN v_no_price THEN NULL ELSE COALESCE(k.owed, mk.owed) END, 'course_cleared', CASE WHEN v_no_price THEN NULL ELSE k.due_cleared END,
        'is_makeup', k.makeup_of IS NOT NULL, 'made_up_on', mk.date,
        'can_make_up', COALESCE(b.status IN ('Cancelled', 'No Show') AND k.course_id = c.course_id AND k.makeup_of IS NULL AND k.course_left_at IS NULL
                                AND (v_course->>'allow_makeups')::boolean, false),
        'due', CASE WHEN v_no_price THEN NULL WHEN b.status IN ('Cancelled', 'No Show') OR k.name IS NOT NULL THEN 0 ELSE GREATEST(b.final_amount - m.paid + m.refunded, 0) END)
        ORDER BY b.created_at, b.id)
      FROM public.bookings b
     CROSS JOIN LATERAL (SELECT
        COALESCE((SELECT sum(amount) FROM public.payments WHERE booking_id = b.id), 0) AS paid,
        COALESCE((SELECT sum(amount) FROM public.payment_refunds WHERE booking_id = b.id), 0) AS refunded) m
      LEFT JOIN LATERAL (SELECT t.name, pk.id, pk.course_id, pk.course_left_at, pk.due_cleared, r.makeup_of,
        CASE WHEN pk.course_id IS NOT NULL THEN GREATEST(pk.final_amount - pk.paid_amount - pk.due_cleared, 0) END AS owed FROM public.package_redemptions r JOIN public.packages pk ON pk.id = r.package_id
        JOIN public.package_types t ON t.id = pk.package_type_id WHERE r.booking_id = b.id LIMIT 1) k ON true
      LEFT JOIN LATERAL (SELECT b2.date, r2.package_id, pk2.course_left_at, GREATEST(pk2.final_amount - pk2.paid_amount - pk2.due_cleared, 0) AS owed FROM public.package_redemptions r2 JOIN public.bookings b2 ON b2.id = r2.booking_id
        JOIN public.packages pk2 ON pk2.id = r2.package_id WHERE r2.makeup_of = b.id LIMIT 1) mk ON true
     WHERE b.class_session_id = c.id AND (b.status <> 'Cancelled' OR m.paid > 0 OR k.name IS NOT NULL OR mk.date IS NOT NULL)), '[]'::jsonb),
    'waitlist', public._class_waiting(c.id));
END $f$;
REVOKE ALL ON FUNCTION public.get_class(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_class(uuid) TO authenticated;

-- Same as 548; nothing can be collected on what was cleared.
CREATE OR REPLACE FUNCTION public.class_pack_collect(p_package uuid, p_tenders jsonb, p_request_id uuid, p_due_holder text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  pk public.packages%ROWTYPE;
  rq public.package_payment_requests%ROWTYPE;
  v_holder text := NULLIF(btrim(COALESCE(p_due_holder, '')), '');
  v_total numeric(10,2);
  v_left numeric(10,2);
  v_ids uuid[] := '{}';
  v_id uuid;
  x record;
BEGIN
  IF (public.get_user_role() IN ('manager', 'admin')) IS NOT TRUE THEN
    RAISE EXCEPTION 'NOT_ALLOWED: Only a manager or admin can take a payment for a pack.' USING ERRCODE = 'PT403';
  END IF;
  -- A class pack, or any pack of a fitness studio (a pack for a private session has no list).
  SELECT * INTO pk FROM public.packages WHERE id = p_package AND org_id = public.get_user_org_id()
     AND (service_ids IS NOT NULL OR EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = packages.org_id AND o.industry_type = 'fitness')) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PACK_NOT_FOUND: This pack was not found.'; END IF;
  IF p_request_id IS NULL THEN RAISE EXCEPTION 'REQUEST_ID_REQUIRED: Please try again.'; END IF;
  v_left := pk.final_amount - pk.paid_amount - pk.due_cleared;
  SELECT * INTO rq FROM public.package_payment_requests WHERE request_id = p_request_id;
  IF FOUND THEN
    IF rq.package_id <> pk.id THEN RAISE EXCEPTION 'REQUEST_ID_USED: This was already used for another payment. Try again.'; END IF;
    RETURN jsonb_build_object('success', true, 'payment_ids', to_jsonb(rq.payment_ids), 'left', v_left, 'replayed', true);
  END IF;
  IF COALESCE(v_left, 0) <= 0 THEN RAISE EXCEPTION 'NOTHING_LEFT: This pack has nothing left to pay.'; END IF;
  IF p_tenders IS NULL OR jsonb_typeof(p_tenders) <> 'array' THEN RAISE EXCEPTION 'AMOUNT_REQUIRED: Enter how much they pay now.'; END IF;
  SELECT sum(round((e->>'amount')::numeric, 2)) INTO v_total FROM jsonb_array_elements(p_tenders) e;
  IF v_total > v_left THEN RAISE EXCEPTION 'TOO_MUCH: That is more than what is left to pay.'; END IF;
  IF v_total < v_left AND COALESCE(v_holder, pk.due_holder_name) IS NULL THEN RAISE EXCEPTION 'DUE_HOLDER_REQUIRED: Name who settles what is left.'; END IF;

  -- A pack sold with one method has no rows: its own payment is read from the package, and the first row below would hide it.
  IF pk.paid_amount > 0 AND NOT EXISTS (SELECT 1 FROM public.package_payments WHERE package_id = pk.id) THEN
    INSERT INTO public.package_payments (package_id, org_id, branch_id, amount, payment_mode, recorded_by, created_at)
    VALUES (pk.id, pk.org_id, pk.branch_id, pk.paid_amount, COALESCE(pk.payment_method, 'Cash'), COALESCE(pk.issued_by, auth.uid()), pk.created_at);
  END IF;
  FOR x IN SELECT * FROM public._split_tenders(p_tenders, v_total, 'class_pack_collect') LOOP
    INSERT INTO public.package_payments (package_id, org_id, branch_id, amount, payment_mode, recorded_by, received_on)
    VALUES (pk.id, pk.org_id, pk.branch_id, x.amount, x.payment_mode, auth.uid(), (now() AT TIME ZONE 'Asia/Kathmandu')::date) RETURNING id INTO v_id;
    v_ids := v_ids || v_id;
  END LOOP;
  UPDATE public.packages SET paid_amount = paid_amount + v_total, due_holder_name = COALESCE(v_holder, due_holder_name),
         payment_method = (SELECT CASE WHEN count(DISTINCT payment_mode) = 1 THEN min(payment_mode) ELSE 'Split' END FROM public.package_payments WHERE package_id = pk.id)
   WHERE id = pk.id;
  INSERT INTO public.package_payment_requests (request_id, package_id, payment_ids, created_by) VALUES (p_request_id, pk.id, v_ids, auth.uid());
  RETURN jsonb_build_object('success', true, 'payment_ids', to_jsonb(v_ids), 'left', v_left - v_total, 'replayed', false);
END $f$;
REVOKE ALL ON FUNCTION public.class_pack_collect(uuid, jsonb, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_pack_collect(uuid, jsonb, uuid, text) TO authenticated;

-- Same as 372; what was cleared is not owed.
CREATE OR REPLACE FUNCTION public._rmo_rows(p_ids uuid[], p_as_of date, p_today date)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT COALESCE(jsonb_agg(to_jsonb(r) ORDER BY r.age_days DESC, r.balance DESC, r.id), '[]'::jsonb)
    FROM (
      SELECT x.* FROM (
        SELECT b.id::text AS id, 'booking'::text AS src, b.booking_number AS ref, b.branch_id, br.name AS branch_name,
               b.customer_name, b.customer_phone, NULLIF(btrim(b.due_holder_name), '') AS responsible,
               COALESCE(b.customer_id::text, NULLIF(b.customer_phone, ''), b.customer_name) AS ckey,
               b.date, (p_as_of - b.date) AS age_days,
               COALESCE(NULLIF(b.service_name_snapshot, ''), '—') AS service, b.therapist_name_snapshot AS staff,
               b.final_amount AS total, COALESCE(pp.paid, 0) AS paid,
               b.final_amount - COALESCE(pp.paid, 0) AS balance,
               CASE WHEN COALESCE(pp.paid, 0) > 0 THEN 'partial' ELSE 'unpaid' END AS kind
          FROM public.bookings b
          JOIN public.branches br ON br.id = b.branch_id
          LEFT JOIN LATERAL (SELECT sum(p.amount) AS paid FROM public.payments p
                              WHERE p.booking_id = b.id AND p.created_at < (p_as_of + 1)::timestamp AT TIME ZONE 'Asia/Kathmandu') pp ON true
         WHERE b.branch_id = ANY (p_ids) AND b.status = 'Completed' AND b.date <= p_as_of
           AND (p_as_of < p_today OR b.payment_status <> 'paid')
        UNION ALL
        SELECT k.id::text, 'package', k.package_code, k.branch_id, br.name,
               COALESCE(c.full_name, k.guest_name, 'Guest'), c.phone, NULLIF(btrim(k.due_holder_name), ''),
               COALESCE(k.customer_id::text, NULLIF(c.phone, ''), COALESCE(k.guest_name, 'Guest')),
               k.issued_date, (p_as_of - k.issued_date),
               COALESCE(pt.name, 'Package'), NULL::text,
               k.final_amount, k.paid_amount, k.final_amount - k.paid_amount - k.due_cleared, 'package'
          FROM public.packages k
          JOIN public.branches br ON br.id = k.branch_id
          LEFT JOIN public.customers c ON c.id = k.customer_id
          LEFT JOIN public.package_types pt ON pt.id = k.package_type_id
         WHERE k.branch_id = ANY (p_ids) AND k.issued_date <= p_as_of
      ) x WHERE x.balance > 0
    ) r;
$$;
REVOKE ALL ON FUNCTION public._rmo_rows(uuid[], date, date) FROM PUBLIC, anon, authenticated;

INSERT INTO public.schema_migrations (version, name) VALUES ('551', 'clear-course-due') ON CONFLICT (version) DO NOTHING;
NOTIFY pgrst, 'reload schema';
COMMIT;
