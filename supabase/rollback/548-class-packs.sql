-- Rollback of migration 548 (class packs). Roll back the app first. Refused while any pack was sold or set up: a pack without its list
-- of classes would pay for any service, and money collected later would move back to the day of the sale.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.packages WHERE service_ids IS NOT NULL) OR EXISTS (SELECT 1 FROM public.package_types WHERE service_ids IS NOT NULL)
     OR EXISTS (SELECT 1 FROM public.package_payments WHERE received_on IS NOT NULL) THEN
    RAISE EXCEPTION 'Class packs exist. Decide what happens to them before rolling back.';
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_copy_pack_classes ON public.packages;
DROP TRIGGER IF EXISTS trg_guard_pack_redemption ON public.package_redemptions;
DROP TRIGGER IF EXISTS trg_guard_pack_spot_payment ON public.payments;
DROP TRIGGER IF EXISTS trg_class_pack_unsettle ON public.bookings;
DROP TRIGGER IF EXISTS trg_class_pack_settle ON public.bookings;
DROP FUNCTION IF EXISTS public.class_pack_unsettle();
DROP FUNCTION IF EXISTS public.class_pack_settle();
DROP FUNCTION IF EXISTS public.copy_pack_classes();
DROP FUNCTION IF EXISTS public.guard_pack_redemption();
DROP FUNCTION IF EXISTS public.guard_pack_spot_payment();
DROP FUNCTION IF EXISTS public.class_pack_type_save(uuid, text, uuid[], integer, numeric, integer, boolean);
DROP FUNCTION IF EXISTS public.class_give_back(uuid, text);
DROP FUNCTION IF EXISTS public.class_pay_options(uuid, uuid);
DROP FUNCTION IF EXISTS public.class_pack_collect(uuid, jsonb, uuid, text);
DROP FUNCTION IF EXISTS public.class_wait_book(uuid, uuid);
DROP FUNCTION IF EXISTS public.class_book(uuid, uuid, text, text, text, text, boolean, uuid, uuid);
DROP FUNCTION IF EXISTS public._class_add_spot(public.class_sessions, uuid, text, uuid, uuid);

-- the previous function bodies, so nothing refers to what is dropped below
CREATE OR REPLACE FUNCTION public._class_end(p_sessions uuid[], p_reason text, p_spot_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE v_people jsonb := public._class_people(p_sessions);
BEGIN
  PERFORM set_config('app.class_write', 'on', true);
  UPDATE public.bookings SET status = 'Cancelled', cancellation_reason = p_spot_reason
   WHERE class_session_id = ANY (p_sessions) AND status NOT IN ('Cancelled', 'No Show');
  PERFORM set_config('app.class_write', 'off', true);
  UPDATE public.class_waitlist SET status = 'removed', closed_at = now() WHERE class_session_id = ANY (p_sessions) AND status = 'waiting';
  UPDATE public.class_sessions SET status = 'cancelled', cancel_reason = p_reason WHERE id = ANY (p_sessions) AND status = 'open';
  RETURN v_people;
END $f$;

CREATE OR REPLACE FUNCTION public._class_add_spot(c public.class_sessions, p_customer uuid, p_walk_in_name text, p_request_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  cu public.customers%ROWTYPE;
  v_label text := left(NULLIF(btrim(COALESCE(p_walk_in_name, '')), ''), 60);
  v_name text;
  v_price numeric;
  v_drop_ins boolean;
  v_need_phone boolean;
  v_id uuid;
  v_number text;
BEGIN
  IF c.status <> 'open' THEN RAISE EXCEPTION 'CLASS_NOT_OPEN: This class is closed, so no one can be added.'; END IF;
  IF public._class_day_closed(c.branch_id, c.date) THEN RAISE EXCEPTION 'DAY_LOCKED: This day has been closed, so no one can be added.'; END IF;
  SELECT class_drop_ins, require_customer_phone INTO v_drop_ins, v_need_phone FROM public.organizations WHERE id = c.org_id;
  IF NOT v_drop_ins THEN RAISE EXCEPTION 'DROP_INS_OFF: This studio does not sell drop-ins.'; END IF;
  IF p_customer IS NOT NULL THEN
    SELECT * INTO cu FROM public.customers WHERE id = p_customer;
    IF COALESCE(v_need_phone, true) AND NULLIF(btrim(COALESCE(cu.phone, '')), '') IS NULL THEN
      RAISE EXCEPTION 'PHONE_REQUIRED: Add a phone number to this customer first.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.bookings WHERE class_session_id = c.id AND customer_id = p_customer AND status NOT IN ('Cancelled', 'No Show')) THEN
      RAISE EXCEPTION 'ALREADY_IN_CLASS: This customer is already booked in this class.';
    END IF;
  END IF;
  IF public._class_booked(c.id) >= c.spots THEN RAISE EXCEPTION 'CLASS_FULL: This class is full.'; END IF;

  SELECT price_npr INTO v_price FROM public.services WHERE id = c.service_id;
  v_name := CASE WHEN p_customer IS NOT NULL THEN cu.full_name ELSE 'Walk-in' || COALESCE(' · ' || v_label, '') END;
  PERFORM set_config('app.class_write', 'on', true);
  INSERT INTO public.bookings (branch_id, service_id, class_session_id, customer_id, customer_name, customer_phone, customer_email, customer_gender,
                               is_walk_in, walk_in_label, date, start_time, status, base_amount, discount_amount, created_by, client_request_id)
  VALUES (c.branch_id, c.service_id, c.id, p_customer, v_name, cu.phone, cu.email, cu.gender,
          p_customer IS NULL, CASE WHEN p_customer IS NULL THEN v_label END, c.date, c.start_time, 'Confirmed', v_price, 0, auth.uid(), p_request_id)
  RETURNING id, booking_number INTO v_id, v_number;
  PERFORM set_config('app.class_write', 'off', true);

  UPDATE public.class_waitlist SET status = 'booked', closed_at = now()
   WHERE class_session_id = c.id AND customer_id = p_customer AND status = 'waiting';
  RETURN jsonb_build_object('booking_id', v_id, 'booking_number', v_number, 'customer_id', p_customer);
END $f$;
REVOKE ALL ON FUNCTION public._class_add_spot(public.class_sessions, uuid, text, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.class_book(
  p_session uuid, p_customer uuid DEFAULT NULL, p_name text DEFAULT NULL, p_phone text DEFAULT NULL, p_email text DEFAULT NULL,
  p_gender text DEFAULT NULL, p_walk_in boolean DEFAULT false, p_request_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE c public.class_sessions; b public.bookings%ROWTYPE;
BEGIN
  c := public._class_take(p_session, false);
  IF p_request_id IS NOT NULL THEN
    SELECT * INTO b FROM public.bookings WHERE client_request_id = p_request_id;
    IF FOUND THEN
      IF b.class_session_id IS DISTINCT FROM c.id OR (p_customer IS NOT NULL AND b.customer_id IS DISTINCT FROM p_customer) THEN
        RAISE EXCEPTION 'REQUEST_ID_USED: This was already used for another booking. Try again.';
      END IF;
      RETURN jsonb_build_object('booking_id', b.id, 'booking_number', b.booking_number, 'customer_id', b.customer_id);
    END IF;
  END IF;
  RETURN public._class_add_spot(c,
    CASE WHEN COALESCE(p_walk_in, false) THEN NULL ELSE public._class_customer(c, p_customer, p_name, p_phone, p_email, p_gender) END,
    p_name, p_request_id);
END $f$;
REVOKE ALL ON FUNCTION public.class_book(uuid, uuid, text, text, text, text, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_book(uuid, uuid, text, text, text, text, boolean, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.class_wait_book(p_wait uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE c public.class_sessions; w public.class_waitlist%ROWTYPE;
BEGIN
  SELECT * INTO w FROM public.class_waitlist WHERE id = p_wait;
  c := public._class_take(w.class_session_id, false);
  SELECT * INTO w FROM public.class_waitlist WHERE id = p_wait FOR UPDATE;
  IF w.status <> 'waiting' THEN RAISE EXCEPTION 'NOT_WAITING: This person is no longer on the waitlist.'; END IF;
  RETURN public._class_add_spot(c, w.customer_id, NULL, NULL);   -- also marks the row booked
END $f$;
REVOKE ALL ON FUNCTION public.class_wait_book(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.class_wait_book(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.class_cancel_spot(p_booking uuid, p_reason text DEFAULT NULL, p_keep_payment boolean DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  c public.class_sessions;
  b public.bookings%ROWTYPE;
  v_session uuid;
  v_hours int;
  v_late boolean;
  v_paid boolean;
  v_keep boolean;
BEGIN
  SELECT class_session_id INTO v_session FROM public.bookings WHERE id = p_booking;
  c := public._class_take(v_session, false);
  SELECT * INTO b FROM public.bookings WHERE id = p_booking FOR UPDATE;
  IF c.status <> 'open' OR b.status IN ('Cancelled', 'No Show') THEN
    RAISE EXCEPTION 'SPOT_NOT_ACTIVE: This booking can no longer be cancelled.';
  END IF;
  SELECT class_cancel_hours INTO v_hours FROM public.organizations WHERE id = c.org_id;
  v_late := c.start_datetime - now() < make_interval(hours => v_hours)
            AND NOT (c.moved_at IS NOT NULL AND b.created_at < c.moved_at AND now() < c.start_datetime);
  v_paid := b.payment_status IN ('paid', 'partial');
  IF v_late AND v_paid AND p_keep_payment IS NULL THEN
    RAISE EXCEPTION 'CHOOSE_REFUND: This is a late cancellation and money was taken. Refund it or keep it?';
  END IF;
  v_keep := COALESCE(p_keep_payment, false);
  IF v_keep AND NOT (v_late AND v_paid) THEN
    RAISE EXCEPTION 'KEEP_NOT_ALLOWED: A payment can only be kept for a late cancellation that was paid.';
  END IF;

  PERFORM set_config('app.class_write', 'on', true);
  UPDATE public.bookings SET status = CASE WHEN v_keep THEN 'No Show' ELSE 'Cancelled' END::booking_status,
         cancellation_reason = CASE WHEN v_late THEN 'Late cancellation' ELSE COALESCE(NULLIF(btrim(p_reason), ''), 'Cancelled by customer') END
   WHERE id = b.id;
  PERFORM set_config('app.class_write', 'off', true);
  RETURN jsonb_build_object('success', true, 'late', v_late, 'kept', v_keep, 'refunded', v_paid AND NOT v_keep,
    'waiting', (SELECT count(*) FROM public.class_waitlist WHERE class_session_id = c.id AND status = 'waiting'));
END $f$;

CREATE OR REPLACE FUNCTION public.class_close(p_session uuid, p_came uuid[])
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE c public.class_sessions; v_came uuid[] := COALESCE(p_came, '{}'); v_n int; v_missed int;
BEGIN
  c := public._class_take(p_session, false);
  IF c.status <> 'open' THEN RAISE EXCEPTION 'CLASS_NOT_OPEN: This class is already closed.'; END IF;
  IF c.start_datetime > now() THEN RAISE EXCEPTION 'CLASS_NOT_STARTED: A class can be closed once it has started.'; END IF;
  PERFORM 1 FROM public.bookings WHERE class_session_id = c.id ORDER BY id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM unnest(v_came) x WHERE NOT EXISTS (
       SELECT 1 FROM public.bookings b WHERE b.id = x AND b.class_session_id = c.id AND b.status NOT IN ('Cancelled', 'No Show'))) THEN
    RAISE EXCEPTION 'SPOT_NOT_IN_CLASS: The list of people changed. Check it and close the class again.';
  END IF;
  PERFORM set_config('app.class_write', 'on', true);
  UPDATE public.bookings SET status = 'Completed' WHERE class_session_id = c.id AND id = ANY (v_came);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  UPDATE public.bookings SET status = 'No Show' WHERE class_session_id = c.id AND status NOT IN ('Cancelled', 'No Show', 'Completed');
  GET DIAGNOSTICS v_missed = ROW_COUNT;
  PERFORM set_config('app.class_write', 'off', true);
  UPDATE public.class_waitlist SET status = 'removed', closed_at = now() WHERE class_session_id = c.id AND status = 'waiting';
  UPDATE public.class_sessions SET status = 'closed', closed_at = now(), closed_by = auth.uid() WHERE id = c.id;
  RETURN jsonb_build_object('success', true, 'came', v_n, 'no_show', v_missed);
END $f$;

CREATE OR REPLACE FUNCTION public.get_class(p_session uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  c public.class_sessions%ROWTYPE;
  v_class jsonb;
  v_hide boolean := public.caller_hides_details();
  v_no_price boolean := public.caller_hides_prices();
BEGIN
  SELECT * INTO c FROM public.class_sessions WHERE id = p_session;
  IF FOUND THEN
    SELECT x INTO v_class FROM jsonb_array_elements(public.get_class_sessions(c.branch_id, c.date, c.date)) x WHERE x->>'id' = p_session::text;
  END IF;
  IF v_class IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED: You cannot see this class.' USING ERRCODE = 'PT403'; END IF;
  RETURN v_class || jsonb_build_object(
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
        'due', CASE WHEN v_no_price THEN NULL WHEN b.status IN ('Cancelled', 'No Show') THEN 0 ELSE GREATEST(b.final_amount - m.paid + m.refunded, 0) END)
        ORDER BY b.created_at, b.id)
      FROM public.bookings b
     CROSS JOIN LATERAL (SELECT
        COALESCE((SELECT sum(amount) FROM public.payments WHERE booking_id = b.id), 0) AS paid,
        COALESCE((SELECT sum(amount) FROM public.payment_refunds WHERE booking_id = b.id), 0) AS refunded) m
     WHERE b.class_session_id = c.id AND (b.status <> 'Cancelled' OR m.paid > 0)), '[]'::jsonb),
    'waitlist', public._class_waiting(c.id));
END $f$;

CREATE OR REPLACE FUNCTION public._sales_rows(p_ids uuid[], p_from date, p_to date)
 RETURNS TABLE(kind text, sale_key text, ref_id uuid, branch_id uuid, sold_on date, sold_at timestamp with time zone, sale_no text, customer_id uuid, customer_name text, customer_phone text, items text, status text, gross numeric, refunded numeric, amount numeric, paid numeric, due numeric, tips numeric, sold_by uuid, qty integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH w AS (SELECT p_from::timestamp AT TIME ZONE 'Asia/Kathmandu' AS d0, (p_to + 1)::timestamp AT TIME ZONE 'Asia/Kathmandu' AS d1),
  sb AS (SELECT * FROM public._sales_book(p_ids, p_from, p_to, false) WHERE kind = 'c' OR amount <> 0),
  -- products sold in the range, not refunded (those count as Sales); refunded ones are listed on their own with 0
  pr AS (
    SELECT ps.id, ps.branch_id, ps.created_at, ps.product_name, ps.variant_name, ps.quantity, ps.total_amount, ps.customer_id, ps.sold_by, ps.booking_id, ps.refunded_at,
           COALESCE((SELECT sum(sp.amount) FROM public.product_sale_payments sp WHERE sp.sale_id = ps.id), ps.total_amount) AS paid,
           (SELECT COALESCE(b.visit_id, b.id) FROM public.bookings b WHERE b.id = ps.booking_id) AS bk
      FROM public.product_sales ps, w
     WHERE ps.branch_id = ANY (p_ids) AND ps.created_at >= w.d0 AND ps.created_at < w.d1
  ),
  prj AS (  -- products that join a service bill of this range
    SELECT pr.bk AS bill_key, sum(pr.total_amount) AS amt, sum(pr.paid) AS paid, string_agg(pr.product_name, ', ') AS names
      FROM pr WHERE pr.refunded_at IS NULL AND pr.bk IN (SELECT bill_key FROM sb) GROUP BY pr.bk
  ),
  fb AS (  -- first booking of each bill in the range (customer, who booked)
    SELECT DISTINCT ON (sb.bill_key) sb.bill_key, b.customer_id, b.customer_name, b.customer_phone, b.created_by, b.date, b.start_time
      FROM sb JOIN public.bookings b ON b.id = sb.booking_id
     ORDER BY sb.bill_key, b.date, b.start_time, b.created_at, b.id
  ),
  bills AS (
    SELECT sb.bill_key, (array_agg(sb.branch_id))[1] AS branch_id, min(sb.bdate) AS d,
           bool_or(sb.kind = 'c') AS has_c, bool_or(sb.kind = 'n') AS has_n,
           sum(CASE WHEN sb.kind = 'c' THEN sb.final ELSE sb.pay END) AS gross,
           sum(sb.ref_thru) FILTER (WHERE sb.kind IN ('c', 'x')) AS refunded,
           sum(sb.amount) AS amount, sum(sb.pay) AS paid, COALESCE(sum(GREATEST(sb.final - sb.pay, 0)) FILTER (WHERE sb.kind = 'c'), 0) AS due,
           count(*) FILTER (WHERE sb.kind = 'c')::int AS n_c,
           string_agg(DISTINCT COALESCE(NULLIF(b.service_name_snapshot, ''), 'Service'), ', ') AS items,
           COALESCE(sum(tp.amt), 0) AS tips
      FROM sb JOIN public.bookings b ON b.id = sb.booking_id
      LEFT JOIN LATERAL (SELECT sum(t.amount) AS amt FROM public.booking_tips t, w WHERE t.booking_id = sb.booking_id AND t.created_at >= w.d0 AND t.created_at < w.d1) tp ON true
     GROUP BY sb.bill_key
  )
  -- services (+ products on the bill)
  SELECT 'service'::text, bl.bill_key::text, (SELECT x.id FROM public.bookings x WHERE x.id = bl.bill_key OR x.visit_id = bl.bill_key ORDER BY x.date, x.start_time, x.created_at LIMIT 1),
         bl.branch_id, bl.d, (bl.d::timestamp + COALESCE(fb.start_time, time '00:00')) AT TIME ZONE 'Asia/Kathmandu',
         COALESCE(fn.bill_number, fn.booking_number), fb.customer_id, fb.customer_name, fb.customer_phone,
         bl.items || COALESCE(', ' || prj.names, ''),
         CASE WHEN bl.has_c THEN CASE WHEN COALESCE(bl.refunded, 0) = 0 THEN 'Completed' WHEN bl.amount - COALESCE(prj.amt, 0) <= 0 THEN 'Refunded' ELSE 'Part refunded' END
              WHEN bl.has_n THEN 'No-show fee' ELSE 'Late-cancel fee' END,
         bl.gross + COALESCE(prj.amt, 0), COALESCE(bl.refunded, 0), bl.amount + COALESCE(prj.amt, 0), bl.paid + COALESCE(prj.paid, 0), bl.due,
         bl.tips, fb.created_by, bl.n_c
    FROM bills bl JOIN fb ON fb.bill_key = bl.bill_key
    LEFT JOIN prj ON prj.bill_key = bl.bill_key
    LEFT JOIN LATERAL (
      SELECT f.booking_number, (SELECT bn.bill_number FROM public.bill_numbers bn WHERE bn.anchor_booking_id = f.id) AS bill_number
        FROM public.bookings f WHERE f.id = bl.bill_key OR f.visit_id = bl.bill_key ORDER BY f.date, f.start_time, f.created_at LIMIT 1) fn ON true
  UNION ALL
  -- stand-alone products (not on a bill of this range)
  SELECT 'product', pr.id::text, pr.id, pr.branch_id, (pr.created_at AT TIME ZONE 'Asia/Kathmandu')::date, pr.created_at, upper(left(pr.id::text, 8)),
         pr.customer_id, c.full_name, c.phone,
         pr.product_name || COALESCE(' (' || pr.variant_name || ')', '') || CASE WHEN pr.quantity > 1 THEN ' x' || pr.quantity ELSE '' END,
         CASE WHEN pr.refunded_at IS NOT NULL THEN 'Refunded' ELSE 'Completed' END,
         pr.total_amount, CASE WHEN pr.refunded_at IS NOT NULL THEN pr.total_amount ELSE 0 END,
         CASE WHEN pr.refunded_at IS NOT NULL THEN 0 ELSE pr.total_amount END, pr.paid, 0, 0, pr.sold_by, pr.quantity
    FROM pr LEFT JOIN public.customers c ON c.id = pr.customer_id
   WHERE pr.bk IS NULL OR pr.bk NOT IN (SELECT bill_key FROM sb)
  UNION ALL
  -- vouchers sold (value = the real money paid; free ones count at 0)
  SELECT 'voucher', v.id::text, v.id, v.branch_id, v.issued_date, COALESCE(v.created_at, v.issued_date::timestamp AT TIME ZONE 'Asia/Kathmandu'), v.voucher_code,
         COALESCE(v.buyer_customer_id, v.customer_id), COALESCE(v.buyer_name, v.guest_name), v.buyer_phone,
         'Voucher' || CASE WHEN v.issue_kind = 'free' THEN ' (free)' ELSE '' END,
         'Prepaid', v.total_amount_issued, 0, COALESCE(t.real, 0), COALESCE(t.allm, 0), 0, 0, v.issued_by, 1
    FROM public.vouchers v
    LEFT JOIN LATERAL (SELECT sum(vp.amount) AS allm,
                              sum(vp.amount) FILTER (WHERE public._dashboard_canon_mode(COALESCE(vp.payment_mode, 'Cash')) NOT IN ('Membership', 'SessionPackage', 'VoucherWallet', 'ReferralWallet', 'ReferralVoucher')) AS real
                         FROM public.voucher_payments vp WHERE vp.voucher_id = v.id) t ON true
   WHERE v.branch_id = ANY (p_ids) AND v.issued_date >= p_from AND v.issued_date <= p_to
  UNION ALL
  -- packages sold
  SELECT 'package', pk.id::text, pk.id, pk.branch_id, pk.issued_date, COALESCE(pk.created_at, pk.issued_date::timestamp AT TIME ZONE 'Asia/Kathmandu'), pk.package_code,
         pk.customer_id, COALESCE(c.full_name, pk.guest_name), c.phone, 'Package',
         'Prepaid', pk.final_amount, 0, COALESCE(t.real, 0), COALESCE(t.allm, 0), 0, 0, pk.issued_by, 1
    FROM public.packages pk LEFT JOIN public.customers c ON c.id = pk.customer_id
    LEFT JOIN LATERAL (SELECT sum(pt.amount) AS allm,
                              sum(pt.amount) FILTER (WHERE public._dashboard_canon_mode(pt.payment_mode) NOT IN ('Membership', 'SessionPackage', 'VoucherWallet', 'ReferralWallet', 'ReferralVoucher')) AS real
                         FROM public.package_tenders pt WHERE pt.package_id = pk.id AND pt.issued_date >= p_from AND pt.issued_date <= p_to) t ON true
   WHERE (pk.branch_id = ANY (p_ids) AND pk.issued_date >= p_from AND pk.issued_date <= p_to)
      OR pk.id IN (SELECT pt2.package_id FROM public.package_tenders pt2 WHERE pt2.branch_id = ANY (p_ids) AND pt2.issued_date >= p_from AND pt2.issued_date <= p_to)
  UNION ALL
  -- membership top-ups (deposits paid with real money)
  SELECT 'membership', mt.id::text, m.id, mt.branch_id, (mt.created_at AT TIME ZONE 'Asia/Kathmandu')::date, mt.created_at, m.membership_number,
         m.customer_id, c.full_name, c.phone, 'Membership top-up',
         'Prepaid', mt.amount, 0,
         CASE WHEN public._dashboard_canon_mode(COALESCE(mt.payment_mode, 'Cash')) IN ('Membership', 'SessionPackage', 'VoucherWallet', 'ReferralWallet', 'ReferralVoucher') THEN 0 ELSE mt.amount END,
         mt.amount, 0, 0, mt.performed_by, 1
    FROM public.membership_transactions mt CROSS JOIN w
    JOIN public.memberships m ON m.id = mt.membership_id LEFT JOIN public.customers c ON c.id = m.customer_id
   WHERE mt.kind = 'deposit' AND mt.voucher_payment_id IS NULL AND mt.branch_id = ANY (p_ids) AND mt.created_at >= w.d0 AND mt.created_at < w.d1;
$function$;

CREATE OR REPLACE FUNCTION public._pay_rows(p_ids uuid[], p_from date, p_to date)
 RETURNS TABLE(id text, kind text, at timestamp with time zone, day date, mode text, amount numeric, prepaid boolean, branch_id uuid, ref text, ref_id uuid, ref_kind text, customer_name text, by_id uuid, notes text, advance boolean, src text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH w AS (SELECT p_from::timestamp AT TIME ZONE 'Asia/Kathmandu' AS d0, (p_to + 1)::timestamp AT TIME ZONE 'Asia/Kathmandu' AS d1),
  x AS (
    SELECT p.id::text AS id, 'payment'::text AS kind, p.created_at AS at, p.payment_mode AS mode, p.amount AS amount, pb.branch_id AS branch_id, pb.booking_number AS ref, pb.id AS ref_id,
           'booking'::text AS ref_kind, pb.customer_name AS customer_name, p.recorded_by AS by_id, p.notes AS notes,
           (pb.date > (p.created_at AT TIME ZONE 'Asia/Kathmandu')::date AND pb.status::text <> 'Cancelled') AS advance, 'booking'::text AS src
      FROM public.payments p JOIN public.bookings pb ON pb.id = p.booking_id, w
     WHERE pb.branch_id = ANY (p_ids) AND p.created_at >= w.d0 AND p.created_at < w.d1
    UNION ALL
    SELECT COALESCE(sp.id, ps.id)::text, 'payment', COALESCE(sp.created_at, ps.created_at), COALESCE(sp.payment_mode, ps.payment_mode), COALESCE(sp.amount, ps.total_amount), ps.branch_id, upper(left(ps.id::text, 8)), ps.id, 'product', c.full_name, ps.sold_by, ps.notes, false, 'product'
      FROM public.product_sales ps LEFT JOIN public.product_sale_payments sp ON sp.sale_id = ps.id LEFT JOIN public.customers c ON c.id = ps.customer_id, w
     WHERE ps.branch_id = ANY (p_ids) AND ps.created_at >= w.d0 AND ps.created_at < w.d1
    UNION ALL
    SELECT vp.id::text, 'payment', vp.created_at, vp.payment_mode, vp.amount, v.branch_id, v.voucher_code, v.id, 'voucher', COALESCE(v.buyer_name, v.guest_name), vp.recorded_by, vp.notes, false, 'voucher'
      FROM public.voucher_payments vp JOIN public.vouchers v ON v.id = vp.voucher_id
     WHERE v.branch_id = ANY (p_ids) AND v.issued_date >= p_from AND v.issued_date <= p_to
    UNION ALL
    SELECT mt.id::text, 'payment', mt.created_at, COALESCE(mt.payment_mode, 'Cash'), mt.amount, mt.branch_id, m.membership_number, m.id, 'membership', c.full_name, mt.performed_by, mt.notes, false, 'membership'
      FROM public.membership_transactions mt JOIN public.memberships m ON m.id = mt.membership_id LEFT JOIN public.customers c ON c.id = m.customer_id, w
     WHERE mt.kind = 'deposit' AND mt.voucher_payment_id IS NULL AND mt.branch_id = ANY (p_ids) AND mt.created_at >= w.d0 AND mt.created_at < w.d1
    UNION ALL
    SELECT pt.payment_id::text, 'payment', pt.created_at, pt.payment_mode, pt.amount, pt.branch_id, pk.package_code, pk.id, 'package', COALESCE(c.full_name, pk.guest_name), pk.issued_by, NULL, false, 'package'
      FROM public.package_tenders pt JOIN public.packages pk ON pk.id = pt.package_id LEFT JOIN public.customers c ON c.id = pk.customer_id
     WHERE pt.branch_id = ANY (p_ids) AND pt.issued_date >= p_from AND pt.issued_date <= p_to
    UNION ALL
    SELECT rf.id::text, 'refund', rf.created_at, NULL, -rf.amount, rb.branch_id, rb.booking_number, rb.id, 'booking', rb.customer_name, rf.refunded_by, rf.reason, false, 'refund'
      FROM public.payment_refunds rf JOIN public.bookings rb ON rb.id = rf.booking_id, w
     WHERE rb.branch_id = ANY (p_ids) AND rf.created_at >= w.d0 AND rf.created_at < w.d1
    UNION ALL
    SELECT COALESCE(sp.id, ps.id)::text, 'refund', ps.refunded_at, NULL, -COALESCE(sp.amount, ps.total_amount), ps.branch_id, upper(left(ps.id::text, 8)), ps.id, 'product', c.full_name, ps.refunded_by, ps.refund_reason, false, 'refund'
      FROM public.product_sales ps LEFT JOIN public.product_sale_payments sp ON sp.sale_id = ps.id LEFT JOIN public.customers c ON c.id = ps.customer_id, w
     WHERE ps.branch_id = ANY (p_ids) AND ps.refunded_at >= w.d0 AND ps.refunded_at < w.d1
       AND public._dashboard_canon_mode(COALESCE(sp.payment_mode, ps.payment_mode)) NOT IN ('Membership', 'ReferralWallet', 'VoucherWallet', 'ReferralVoucher', 'SessionPackage')
    UNION ALL
    SELECT t.id::text, 'tip', t.created_at, NULL, t.amount, tb.branch_id, tb.booking_number, tb.id, 'booking', tb.customer_name, t.recorded_by, t.notes, false, 'tip'
      FROM public.booking_tips t JOIN public.bookings tb ON tb.id = t.booking_id, w
     WHERE tb.branch_id = ANY (p_ids) AND t.created_at >= w.d0 AND t.created_at < w.d1
  )
  SELECT x.id, x.kind, x.at, (x.at AT TIME ZONE 'Asia/Kathmandu')::date, public._dashboard_canon_mode(x.mode), x.amount,
         COALESCE(public._dashboard_canon_mode(x.mode) IN ('Membership', 'ReferralWallet', 'VoucherWallet', 'ReferralVoucher', 'SessionPackage'), false),
         x.branch_id, x.ref, x.ref_id, x.ref_kind, x.customer_name, x.by_id, x.notes, x.advance, x.src
    FROM x WHERE x.amount <> 0;
$function$;

CREATE OR REPLACE FUNCTION public.get_sales_day(p_branch_ids uuid[], p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_ids uuid[]; d0 timestamptz; d1 timestamptz; v_ref numeric; v_in numeric; v_cash numeric;
  v_lines jsonb; v_prepaid jsonb; v_method jsonb; v_src jsonb; v_use jsonb; v_tips jsonb; v_bridge jsonb; v_sales numeric; v_sold numeric;
BEGIN
  v_ids := public._sales_scope(p_branch_ids);
  IF p_day IS NULL THEN RAISE EXCEPTION 'Invalid date' USING ERRCODE = '22023'; END IF;
  IF cardinality(v_ids) = 0 THEN RETURN '{}'::jsonb; END IF;
  d0 := p_day::timestamp AT TIME ZONE 'Asia/Kathmandu'; d1 := (p_day + 1)::timestamp AT TIME ZONE 'Asia/Kathmandu';

  -- LEFT: what was sold (earned). qty / refund qty / gross / refund per item type.
  WITH sbk AS (
    SELECT sb.*, COALESCE(s.is_addon, false) AS addon
      FROM public._sales_book(v_ids, p_day, p_day, true) sb JOIN public.bookings b ON b.id = sb.booking_id LEFT JOIN public.services s ON s.id = b.service_id
  ), l AS (
    SELECT 1 AS ord, 'service' AS key, count(*)::int AS qty, (count(*) FILTER (WHERE ref_thru > 0))::int AS rq, COALESCE(sum(final), 0) AS gross, COALESCE(sum(ref_thru), 0) AS ref FROM sbk WHERE kind = 'c' AND NOT addon
    UNION ALL SELECT 2, 'addon', count(*)::int, (count(*) FILTER (WHERE ref_thru > 0))::int, COALESCE(sum(final), 0), COALESCE(sum(ref_thru), 0) FROM sbk WHERE kind = 'c' AND addon
    UNION ALL SELECT 3, 'product', COALESCE(sum(ps.quantity), 0)::int, 0, COALESCE(sum(ps.total_amount), 0), 0 FROM public.product_sales ps
       WHERE ps.branch_id = ANY (v_ids) AND ps.refunded_at IS NULL AND ps.created_at >= d0 AND ps.created_at < d1
    UNION ALL SELECT 4, 'noshow', count(*)::int, 0, COALESCE(sum(pay), 0), 0 FROM sbk WHERE kind = 'n' AND pay > 0
    UNION ALL SELECT 5, 'latecancel', count(*)::int, (count(*) FILTER (WHERE ref_thru > 0))::int, COALESCE(sum(pay), 0), COALESCE(sum(ref_thru), 0) FROM sbk WHERE kind = 'x' AND pay - ref_thru > 0
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('key', key, 'qty', qty, 'refund_qty', rq, 'gross', gross, 'refund', ref, 'amount', gross - ref) ORDER BY ord), '[]'::jsonb),
         COALESCE(sum(gross - ref), 0)
    INTO v_lines, v_sales FROM l;

  -- prepaid sold (not sales): vouchers / packages / memberships by issue date; free vouchers count qty at 0
  SELECT COALESCE(jsonb_agg(jsonb_build_object('key', k, 'qty', n, 'free_qty', fr, 'amount', amt) ORDER BY k), '[]'::jsonb), COALESCE(sum(amt), 0)
    INTO v_prepaid, v_sold
    FROM (SELECT kind AS k, count(*)::int AS n, (count(*) FILTER (WHERE items LIKE '%(free)%'))::int AS fr, COALESCE(sum(amount), 0) AS amt
            FROM public._sales_rows(v_ids, p_day, p_day) WHERE status = 'Prepaid' GROUP BY kind) q;

  -- RIGHT: money in on the Nepal day = the Close card (same helper functions), refunds paid back, by method
  SELECT COALESCE(sum(amount), 0), COALESCE(sum(amount) FILTER (WHERE payment_mode = 'Cash'), 0) INTO v_in, v_cash FROM public._dashboard_money_in(v_ids, p_day);
  SELECT COALESCE(sum(amount), 0) INTO v_ref FROM public._dashboard_refund_rows(v_ids, p_day);
  WITH mi AS (SELECT payment_mode AS m, sum(amount) AS c FROM public._dashboard_money_in(v_ids, p_day) GROUP BY 1),
       a AS (SELECT m, c FROM mi UNION ALL SELECT 'Cash', 0 WHERE v_ref <> 0 AND NOT EXISTS (SELECT 1 FROM mi WHERE m = 'Cash'))
  SELECT COALESCE(jsonb_agg(jsonb_build_object('mode', m, 'collected', c, 'refunds', CASE WHEN m = 'Cash' THEN v_ref ELSE 0 END,
                                               'net', c - CASE WHEN m = 'Cash' THEN v_ref ELSE 0 END) ORDER BY c DESC, m), '[]'::jsonb)
    INTO v_method FROM a;
  SELECT COALESCE(jsonb_object_agg(src, t), '{}'::jsonb) INTO v_src FROM (SELECT src, sum(amount) AS t FROM public._dashboard_money_in(v_ids, p_day) GROUP BY src) z;

  -- paid from prepaid on the day (listed, never in Money in)
  SELECT jsonb_build_object('total', COALESCE(sum(amount), 0), 'n', count(*),
           'by', jsonb_build_object('membership', COALESCE(sum(amount) FILTER (WHERE m = 'Membership'), 0), 'package', COALESCE(sum(amount) FILTER (WHERE m = 'SessionPackage'), 0),
                                    'voucher', COALESCE(sum(amount) FILTER (WHERE m = 'VoucherWallet'), 0),
                                    'other', COALESCE(sum(amount) FILTER (WHERE m IN ('ReferralWallet', 'ReferralVoucher')), 0)))
    INTO v_use
    FROM (
      SELECT public._dashboard_canon_mode(p.payment_mode) AS m, p.amount FROM public.payments p JOIN public.bookings pb ON pb.id = p.booking_id
       WHERE pb.branch_id = ANY (v_ids) AND p.created_at >= d0 AND p.created_at < d1
      UNION ALL
      SELECT public._dashboard_canon_mode(sp.payment_mode), sp.amount FROM public.product_sale_payments sp JOIN public.product_sales ps ON ps.id = sp.sale_id
       WHERE ps.branch_id = ANY (v_ids) AND ps.refunded_at IS NULL AND ps.created_at >= d0 AND ps.created_at < d1
      UNION ALL
      SELECT public._dashboard_canon_mode(vp.payment_mode), vp.amount FROM public.voucher_payments vp JOIN public.vouchers v ON v.id = vp.voucher_id
       WHERE v.branch_id = ANY (v_ids) AND v.issued_date = p_day
      UNION ALL
      SELECT public._dashboard_canon_mode(pt.payment_mode), pt.amount FROM public.package_tenders pt WHERE pt.branch_id = ANY (v_ids) AND pt.issued_date = p_day
    ) u WHERE m IN ('Membership', 'SessionPackage', 'VoucherWallet', 'ReferralWallet', 'ReferralVoucher');

  SELECT jsonb_build_object('amount', COALESCE(sum(t.amount), 0), 'count', count(*)) INTO v_tips
    FROM public.booking_tips t JOIN public.bookings tb ON tb.id = t.booking_id
   WHERE tb.branch_id = ANY (v_ids) AND t.created_at >= d0 AND t.created_at < d1;

  -- bridge Sales -> Money in (Business health's rule, same parts)
  SELECT jsonb_build_object(
           'not_paid', COALESCE(sum(GREATEST(final - pay, 0)) FILTER (WHERE kind = 'c'), 0),
           'overpaid', COALESCE(sum(GREATEST(pay - final, 0)) FILTER (WHERE kind = 'c'), 0),
           'paid_before', COALESCE(sum(bef) FILTER (WHERE kind IN ('c', 'n', 'x')), 0),
           'earlier', COALESCE(sum(inp) FILTER (WHERE kind = 'o' AND st IN ('Completed', 'No Show') AND bdate < p_day), 0),
           'advance', COALESCE(sum(inp) FILTER (WHERE kind = 'o' AND st <> 'Cancelled' AND NOT (st IN ('Completed', 'No Show') AND bdate < p_day)), 0),
           'other', COALESCE(sum(inp - ref_in) FILTER (WHERE kind = 'o' AND st = 'Cancelled'), 0),
           'refunds', COALESCE(sum(ref_in) FILTER (WHERE st <> 'Cancelled' OR kind = 'x'), 0)
             + COALESCE((SELECT sum(COALESCE(sp.amount, ps.total_amount)) FROM public.product_sales ps LEFT JOIN public.product_sale_payments sp ON sp.sale_id = ps.id
                          WHERE ps.branch_id = ANY (v_ids) AND ps.refunded_at >= d0 AND ps.refunded_at < d1
                            AND public._dashboard_canon_mode(COALESCE(sp.payment_mode, ps.payment_mode)) NOT IN ('Membership', 'ReferralWallet', 'VoucherWallet', 'ReferralVoucher', 'SessionPackage')), 0),
           'refunded_delivered', COALESCE(sum(ref_thru) FILTER (WHERE kind IN ('c', 'x')), 0),
           'refunded_products', COALESCE((SELECT sum(COALESCE(sp.amount, ps.total_amount)) FROM public.product_sales ps LEFT JOIN public.product_sale_payments sp ON sp.sale_id = ps.id
                          WHERE ps.branch_id = ANY (v_ids) AND ps.refunded_at IS NOT NULL AND ps.created_at >= d0 AND ps.created_at < d1
                            AND public._dashboard_canon_mode(COALESCE(sp.payment_mode, ps.payment_mode)) NOT IN ('Membership', 'ReferralWallet', 'VoucherWallet', 'ReferralVoucher', 'SessionPackage')), 0),
           'use', COALESCE(sum(pm + pk + pv + po) FILTER (WHERE kind IN ('c', 'n', 'x')), 0)
             + COALESCE((SELECT sum(sp.amount) FROM public.product_sale_payments sp JOIN public.product_sales ps ON ps.id = sp.sale_id
                          WHERE ps.branch_id = ANY (v_ids) AND ps.refunded_at IS NULL AND ps.created_at >= d0 AND ps.created_at < d1
                            AND public._dashboard_canon_mode(sp.payment_mode) IN ('Membership', 'ReferralWallet', 'VoucherWallet', 'ReferralVoucher', 'SessionPackage')), 0))
    INTO v_bridge FROM public._sales_book(v_ids, p_day, p_day, true);

  RETURN jsonb_build_object(
    'day', p_day, 'lines', v_lines, 'sales', v_sales, 'prepaid', v_prepaid, 'prepaid_sold', v_sold,
    'money_in', v_in, 'refunds_paid', v_ref, 'taken', v_in - v_ref, 'cash_expected', v_cash - v_ref,
    'by_method', v_method, 'by_source', v_src, 'paid_from_prepaid', v_use, 'tips', v_tips, 'bridge', v_bridge,
    -- ZNLY-234 close figures, same helpers as get_day_money: what a CLOSED day held at close, what came after (NULL when the day is open / several branches)
    'after_close', (SELECT jsonb_build_object('amount', ac.amount, 'cash', ac.cash) FROM public._dashboard_after_close(v_ids, p_day) ac),
    'at_close', public._dashboard_at_close(v_ids, p_day),
    'closed_by', (SELECT u.full_name FROM public.daily_reports dr JOIN public.users u ON u.id = dr.closed_by WHERE cardinality(v_ids) = 1 AND dr.branch_id = v_ids[1] AND dr.report_date = p_day));
END;
$function$;

CREATE OR REPLACE FUNCTION public.can_delete_service(p_service_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT NOT EXISTS (
    SELECT 1 FROM bookings WHERE service_id = p_service_id LIMIT 1
  )
    AND NOT EXISTS (SELECT 1 FROM public.class_sessions WHERE service_id = p_service_id)
    AND NOT EXISTS (SELECT 1 FROM public.class_schedules WHERE service_id = p_service_id);
$function$;

CREATE OR REPLACE VIEW public.package_tenders WITH (security_invoker = true) AS
SELECT pp.id AS payment_id, pp.package_id, pp.org_id, pp.branch_id, pk.issued_date AS issued_date,
       pp.amount, pp.payment_mode, pp.created_at, 'split'::text AS source
  FROM public.package_payments pp
  JOIN public.packages pk ON pk.id = pp.package_id
UNION ALL
SELECT pk.id, pk.id, pk.org_id, pk.branch_id, pk.issued_date, pk.paid_amount, COALESCE(pk.payment_method, 'Cash'::text), pk.created_at, 'legacy'::text
  FROM public.packages pk
 WHERE pk.paid_amount > 0 AND NOT EXISTS (SELECT 1 FROM public.package_payments pp WHERE pp.package_id = pk.id);

DROP FUNCTION IF EXISTS public._class_return_pack(uuid[], text);
DROP FUNCTION IF EXISTS public._class_pack_problem(public.class_sessions, public.packages, uuid);
DROP TABLE IF EXISTS public.package_payment_requests;
DROP INDEX IF EXISTS public.idx_package_redemptions_booking;
ALTER TABLE public.package_payments DROP COLUMN IF EXISTS received_on;
ALTER TABLE public.packages DROP COLUMN IF EXISTS service_ids;
ALTER TABLE public.package_types DROP COLUMN IF EXISTS service_ids;

DELETE FROM public.schema_migrations WHERE version = '548';
NOTIFY pgrst, 'reload schema';
COMMIT;
