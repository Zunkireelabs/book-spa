-- Migration 452: Sales & Finance departments (ZNLY-476).
--
-- Three read-only RPCs (get_sales_rows, get_sales_day, get_payments_rows) + internal helpers, and two Business health changes so that
-- the new pages and Business health say the same number for the same day:
--   1. Money kept on a Cancelled, not-refunded booking dated in the period (payments less refunds) is now part of Sales ("late-cancel fees"),
--      like the money kept on No Show. It used to sit in the bridge line "other".
--   2. Vouchers' cash counts on vouchers.issued_date (not voucher_payments.created_at) = the Close card (get_day_money / _dashboard_money_in).
-- 3. One cash rule for the Close card and Business health (money in on the day it came in, out on the day it was paid back): product refunds, products without payment rows, voucher-paid membership deposits.
-- Everything else in _rbh_period is migration 444's. No table / policy change; indexes only.
-- Idempotent. Applied: stage - / prod -.

BEGIN;

CREATE INDEX IF NOT EXISTS idx_product_sales_branch_created ON public.product_sales (branch_id, created_at);
CREATE INDEX IF NOT EXISTS idx_vouchers_branch_issued ON public.vouchers (branch_id, issued_date);
CREATE INDEX IF NOT EXISTS idx_packages_branch_issued ON public.packages (branch_id, issued_date);
CREATE INDEX IF NOT EXISTS idx_membership_txns_branch_created ON public.membership_transactions (branch_id, created_at) WHERE kind = 'deposit';
CREATE INDEX IF NOT EXISTS idx_payment_refunds_created ON public.payment_refunds (created_at);
CREATE INDEX IF NOT EXISTS idx_booking_tips_created ON public.booking_tips (created_at);

-- Who may read: manager / admin / admin_viewer who can view prices; branches = the caller's org (managers: their own branches). NULL = every allowed branch.
CREATE OR REPLACE FUNCTION public._sales_scope(p_branch_ids uuid[])
RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $f$
DECLARE v_role text; v_org uuid; v_prices boolean; v_ids uuid[];
BEGIN
  SELECT u.role::text, u.org_id, u.can_view_prices INTO v_role, v_org, v_prices FROM public.users u WHERE u.id = auth.uid();
  IF v_role IS NULL OR v_role NOT IN ('manager', 'admin', 'admin_viewer') THEN
    RAISE EXCEPTION 'Not available for your role' USING ERRCODE = '42501';
  END IF;
  IF v_prices IS NOT TRUE THEN
    RAISE EXCEPTION 'Prices are hidden for this login' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(array_agg(br.id), '{}') INTO v_ids FROM public.branches br
   WHERE br.org_id = v_org AND (p_branch_ids IS NULL OR br.id = ANY (p_branch_ids))
     AND (v_role IN ('admin', 'admin_viewer') OR br.id = ANY (public.get_user_branch_ids()));
  RETURN v_ids;
END;
$f$;

-- One row per booking that matters for Sales (same per-booking numbers Business health builds). kind: c = Completed dated in range, n = No Show kept money,
-- x = Cancelled kept money (late-cancel fee), o = any other booking with money moved in the range (only when p_all; feeds the bridge).
CREATE OR REPLACE FUNCTION public._sales_book(p_ids uuid[], p_from date, p_to date, p_all boolean)
RETURNS TABLE(booking_id uuid, bill_key uuid, branch_id uuid, bdate date, st text, final numeric, pay numeric, bef numeric, inp numeric,
              pm numeric, pk numeric, pv numeric, po numeric, ref_thru numeric, ref_in numeric, amount numeric, kind text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $f$
  WITH w AS (SELECT p_from::timestamp AT TIME ZONE 'Asia/Kathmandu' AS d0, (p_to + 1)::timestamp AT TIME ZONE 'Asia/Kathmandu' AS d1),
  r AS (
    SELECT b.id, COALESCE(b.visit_id, b.id) AS bk, b.branch_id, b.date AS dt, b.status::text AS st, b.final_amount AS final,
           COALESCE(pp.pay, 0) AS pay, COALESCE(pp.bef, 0) AS bef, COALESCE(pp.inp, 0) AS inp,
           COALESCE(pp.pm, 0) AS pm, COALESCE(pp.pk, 0) AS pk, COALESCE(pp.pv, 0) AS pv, COALESCE(pp.po, 0) AS po,
           COALESCE(rr.thru, 0) AS ref_thru, COALESCE(rr.inn, 0) AS ref_in
      FROM public.bookings b CROSS JOIN w
      LEFT JOIN LATERAL (
        SELECT sum(p.amount) AS pay,
               sum(p.amount) FILTER (WHERE public._dashboard_canon_mode(p.payment_mode) NOT IN ('Membership', 'SessionPackage', 'VoucherWallet', 'ReferralWallet', 'ReferralVoucher') AND p.created_at < w.d0) AS bef,
               sum(p.amount) FILTER (WHERE public._dashboard_canon_mode(p.payment_mode) NOT IN ('Membership', 'SessionPackage', 'VoucherWallet', 'ReferralWallet', 'ReferralVoucher') AND p.created_at >= w.d0) AS inp,
               sum(p.amount) FILTER (WHERE public._dashboard_canon_mode(p.payment_mode) = 'Membership') AS pm,
               sum(p.amount) FILTER (WHERE public._dashboard_canon_mode(p.payment_mode) = 'SessionPackage') AS pk,
               sum(p.amount) FILTER (WHERE public._dashboard_canon_mode(p.payment_mode) = 'VoucherWallet') AS pv,
               sum(p.amount) FILTER (WHERE public._dashboard_canon_mode(p.payment_mode) IN ('ReferralWallet', 'ReferralVoucher')) AS po
          FROM public.payments p WHERE p.booking_id = b.id AND p.created_at < w.d1) pp ON true
      LEFT JOIN LATERAL (
        SELECT sum(rf.amount) AS thru, sum(rf.amount) FILTER (WHERE rf.created_at >= w.d0) AS inn
          FROM public.payment_refunds rf WHERE rf.booking_id = b.id AND rf.created_at < w.d1) rr ON true
     WHERE b.branch_id = ANY (p_ids)
       AND ((b.date >= p_from AND b.date <= p_to AND (b.status::text IN ('Completed', 'No Show') OR (b.status::text = 'Cancelled' AND COALESCE(pp.pay, 0) > 0)))
            OR (p_all AND (EXISTS (SELECT 1 FROM public.payments p WHERE p.booking_id = b.id AND p.created_at >= w.d0 AND p.created_at < w.d1)
                           OR EXISTS (SELECT 1 FROM public.payment_refunds rf WHERE rf.booking_id = b.id AND rf.created_at >= w.d0 AND rf.created_at < w.d1))))
  )
  SELECT r.id, r.bk, r.branch_id, r.dt, r.st, r.final, r.pay, r.bef, r.inp, r.pm, r.pk, r.pv, r.po, r.ref_thru, r.ref_in,
         CASE WHEN k = 'c' THEN r.final - r.ref_thru WHEN k = 'n' THEN r.pay WHEN k = 'x' THEN r.pay - r.ref_thru ELSE 0 END, k
    FROM r CROSS JOIN LATERAL (SELECT CASE WHEN r.dt >= p_from AND r.dt <= p_to AND r.st = 'Completed' THEN 'c'
                                           WHEN r.dt >= p_from AND r.dt <= p_to AND r.st = 'No Show' THEN 'n'
                                           WHEN r.dt >= p_from AND r.dt <= p_to AND r.st = 'Cancelled' AND r.pay > 0 THEN 'x' ELSE 'o' END AS k) kk(k);
$f$;

-- One row per sale in the range. Service bill = one visit (or booking) incl. the products sold on it; a stand-alone product, voucher, package or membership top-up is its own sale.
-- amount = what counts as Sales (services/products) or as Prepaid sold (real-money tenders). due = unpaid part of Completed bills (Business health's "not paid yet").
CREATE OR REPLACE FUNCTION public._sales_rows(p_ids uuid[], p_from date, p_to date)
RETURNS TABLE(kind text, sale_key text, ref_id uuid, branch_id uuid, sold_on date, sold_at timestamptz, sale_no text, customer_id uuid, customer_name text,
              customer_phone text, items text, status text, gross numeric, refunded numeric, amount numeric, paid numeric, due numeric, tips numeric, sold_by uuid, qty int)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $f$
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
$f$;

-- Every money movement of a range, one row each: booking / product / voucher / membership / package payments, refunds (negative) and tips.
-- Same inclusion rules as _dashboard_money_in and _dashboard_refund_rows, over a range (a refunded product sale counts as a refund only on a later day than its sale).
CREATE OR REPLACE FUNCTION public._pay_rows(p_ids uuid[], p_from date, p_to date)
RETURNS TABLE(id text, kind text, at timestamptz, day date, mode text, amount numeric, prepaid boolean, branch_id uuid, ref text, ref_id uuid, ref_kind text,
              customer_name text, by_id uuid, notes text, advance boolean, src text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $f$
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
$f$;

CREATE OR REPLACE FUNCTION public.get_sales_rows(
  p_branch_ids uuid[], p_from date, p_to date, p_q text DEFAULT NULL, p_types text[] DEFAULT NULL, p_statuses text[] DEFAULT NULL,
  p_sold_by uuid DEFAULT NULL, p_sort text DEFAULT 'date_desc', p_limit int DEFAULT 50, p_offset int DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $f$
DECLARE v_ids uuid[]; v_q text; v_lim int := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 500); v_off int := GREATEST(COALESCE(p_offset, 0), 0); v_rows jsonb; v_tot jsonb; v_people jsonb;
BEGIN
  v_ids := public._sales_scope(p_branch_ids);
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 400 THEN RAISE EXCEPTION 'Invalid date range' USING ERRCODE = '22023'; END IF;
  IF cardinality(v_ids) = 0 THEN
    RETURN jsonb_build_object('rows', '[]'::jsonb, 'people', '[]'::jsonb, 'totals', jsonb_build_object('sales', 0, 'prepaid_sold', 0, 'due', 0, 'tips', 0, 'count', 0, 'bills', 0, 'prepaid_count', 0));
  END IF;
  v_q := NULLIF(btrim(p_q), '');
  WITH r AS MATERIALIZED (
    SELECT sr.*, br.name AS branch_name, u.full_name AS sold_by_name
      FROM public._sales_rows(v_ids, p_from, p_to) sr JOIN public.branches br ON br.id = sr.branch_id LEFT JOIN public.users u ON u.id = sr.sold_by
  ), f AS (
    SELECT r.* FROM r
     WHERE (p_types IS NULL OR cardinality(p_types) = 0 OR r.kind = ANY (p_types))
       AND (p_statuses IS NULL OR cardinality(p_statuses) = 0 OR r.status = ANY (p_statuses))
       AND (p_sold_by IS NULL OR r.sold_by = p_sold_by)
       AND (v_q IS NULL OR r.customer_name ILIKE '%' || v_q || '%' OR r.customer_phone ILIKE '%' || v_q || '%' OR r.sale_no ILIKE '%' || v_q || '%' OR r.items ILIKE '%' || v_q || '%')
  ), pg AS (
    SELECT f.*, row_number() OVER (ORDER BY
             CASE WHEN p_sort = 'amount_desc' THEN f.amount END DESC NULLS LAST,
             CASE WHEN p_sort = 'amount_asc' THEN f.amount END ASC NULLS LAST,
             CASE WHEN p_sort = 'customer' THEN lower(f.customer_name) END ASC NULLS LAST,
             CASE WHEN p_sort = 'date_asc' THEN f.sold_at END ASC,
             f.sold_at DESC, f.sale_key) AS rn
      FROM f
  )
  SELECT (SELECT COALESCE(jsonb_agg(to_jsonb(s) - 'rn' ORDER BY s.rn), '[]'::jsonb) FROM (SELECT * FROM pg WHERE pg.rn > v_off AND pg.rn <= v_off + v_lim) s),
         (SELECT jsonb_build_object('sales', COALESCE(sum(amount) FILTER (WHERE status <> 'Prepaid'), 0), 'prepaid_sold', COALESCE(sum(amount) FILTER (WHERE status = 'Prepaid'), 0),
                 'due', COALESCE(sum(due), 0), 'tips', COALESCE(sum(tips), 0), 'count', count(*), 'bills', count(*) FILTER (WHERE status <> 'Prepaid'),
                 'prepaid_count', count(*) FILTER (WHERE status = 'Prepaid')) FROM f),
         (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.nm) ORDER BY p.nm), '[]'::jsonb) FROM (SELECT DISTINCT sold_by AS id, sold_by_name AS nm FROM r WHERE sold_by IS NOT NULL AND sold_by_name IS NOT NULL) p)
    INTO v_rows, v_tot, v_people;
  RETURN jsonb_build_object('rows', v_rows, 'totals', v_tot, 'people', v_people, 'from', p_from, 'to', p_to);
END;
$f$;

CREATE OR REPLACE FUNCTION public.get_sales_day(p_branch_ids uuid[], p_day date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $f$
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
$f$;

CREATE OR REPLACE FUNCTION public.get_payments_rows(
  p_branch_ids uuid[], p_from date, p_to date, p_q text DEFAULT NULL, p_kinds text[] DEFAULT NULL, p_methods text[] DEFAULT NULL,
  p_taken_by uuid DEFAULT NULL, p_sort text DEFAULT 'date_desc', p_limit int DEFAULT 50, p_offset int DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $f$
DECLARE v_ids uuid[]; v_q text; v_lim int := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 500); v_off int := GREATEST(COALESCE(p_offset, 0), 0); v_rows jsonb; v_tot jsonb; v_n int; v_people jsonb;
BEGIN
  v_ids := public._sales_scope(p_branch_ids);
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 400 THEN RAISE EXCEPTION 'Invalid date range' USING ERRCODE = '22023'; END IF;
  IF cardinality(v_ids) = 0 THEN
    RETURN jsonb_build_object('rows', '[]'::jsonb, 'n', 0, 'totals', jsonb_build_object('money_in', 0, 'by_method', '{}'::jsonb, 'paid_from_prepaid', 0, 'tips', 0, 'refunds', 0, 'count', 0));
  END IF;
  v_q := NULLIF(btrim(p_q), '');
  WITH r AS MATERIALIZED (
    SELECT pr.*, br.name AS branch_name, u.full_name AS by_name
      FROM public._pay_rows(v_ids, p_from, p_to) pr JOIN public.branches br ON br.id = pr.branch_id LEFT JOIN public.users u ON u.id = pr.by_id
  ), b AS (  -- kind filter = payment / refund / tip (or the source: booking, product, voucher, membership, package)
    SELECT r.* FROM r
     WHERE (p_kinds IS NULL OR cardinality(p_kinds) = 0 OR r.kind = ANY (p_kinds) OR r.src = ANY (p_kinds))
       AND (p_taken_by IS NULL OR r.by_id = p_taken_by)
       AND (v_q IS NULL OR r.customer_name ILIKE '%' || v_q || '%' OR r.ref ILIKE '%' || v_q || '%' OR r.mode ILIKE '%' || v_q || '%' OR r.notes ILIKE '%' || v_q || '%')
  ), f AS (
    SELECT b.* FROM b WHERE (p_methods IS NULL OR cardinality(p_methods) = 0 OR b.mode = ANY (p_methods))
  ), pg AS (
    SELECT f.*, row_number() OVER (ORDER BY
             CASE WHEN p_sort = 'amount_desc' THEN abs(f.amount) END DESC NULLS LAST,
             CASE WHEN p_sort = 'amount_asc' THEN abs(f.amount) END ASC NULLS LAST,
             CASE WHEN p_sort = 'customer' THEN lower(f.customer_name) END ASC NULLS LAST,
             CASE WHEN p_sort = 'date_asc' THEN f.at END ASC,
             f.at DESC, f.id) AS rn
      FROM f
  )
  SELECT (SELECT COALESCE(jsonb_agg(to_jsonb(s) - 'rn' ORDER BY s.rn), '[]'::jsonb) FROM (SELECT * FROM pg WHERE pg.rn > v_off AND pg.rn <= v_off + v_lim) s),
         (SELECT count(*) FROM f)::int,
         -- cards: whole range, with every filter except the method (the cards are the method filter)
         (SELECT jsonb_build_object(
            'money_in', COALESCE(sum(amount) FILTER (WHERE kind IN ('payment', 'refund') AND NOT prepaid), 0),
            'collected', COALESCE(sum(amount) FILTER (WHERE kind = 'payment' AND NOT prepaid), 0),
            'refunds', COALESCE(-sum(amount) FILTER (WHERE kind = 'refund'), 0),
            'by_method', COALESCE((SELECT jsonb_object_agg(m.mode, m.t) FROM (SELECT mode, sum(amount) AS t FROM b WHERE kind = 'payment' AND NOT prepaid GROUP BY mode) m), '{}'::jsonb),
            'paid_from_prepaid', COALESCE(sum(amount) FILTER (WHERE kind = 'payment' AND prepaid), 0),
            'by_prepaid', COALESCE((SELECT jsonb_object_agg(m.mode, m.t) FROM (SELECT mode, sum(amount) AS t FROM b WHERE kind = 'payment' AND prepaid GROUP BY mode) m), '{}'::jsonb),
            'tips', COALESCE(sum(amount) FILTER (WHERE kind = 'tip'), 0),
            'count', count(*)) FROM b),
         (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.nm) ORDER BY p.nm), '[]'::jsonb) FROM (SELECT DISTINCT by_id AS id, by_name AS nm FROM r WHERE by_id IS NOT NULL AND by_name IS NOT NULL) p)
    INTO v_rows, v_n, v_tot, v_people;
  RETURN jsonb_build_object('rows', v_rows, 'n', v_n, 'totals', v_tot, 'people', v_people, 'from', p_from, 'to', p_to);
END;
$f$;


-- ZNLY-476: ONE cash rule for the Close card and Business health: money counts IN on the day it came in and OUT on the day it was paid back, whatever happens later.
--  - a product sale's money counts on its sale day even if the sale is refunded later (it used to vanish, and the refund was then taken off again on the refund day)
--  - every product refund is a refund on its refund day (same-day ones net to 0)
--  - a product sale with no product_sale_payments row (older data) counts with product_sales.payment_mode / total_amount
--  - a membership deposit paid by voucher (voucher_payment_id) was counted when the voucher was sold: not new money
CREATE OR REPLACE FUNCTION public._dashboard_money_in(p_branches uuid[], p_day date)
 RETURNS TABLE(payment_mode text, amount numeric, src text, branch_id uuid, at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH w AS (SELECT p_day::timestamp AT TIME ZONE 'Asia/Kathmandu' AS d0, (p_day + 1)::timestamp AT TIME ZONE 'Asia/Kathmandu' AS d1),
  skip AS (SELECT unnest(ARRAY['Membership', 'ReferralWallet', 'VoucherWallet', 'ReferralVoucher', 'SessionPackage']) AS m)
  SELECT public._dashboard_canon_mode(x.payment_mode) AS payment_mode, x.amount, x.src, x.branch_id, x.at FROM (
    SELECT p.payment_mode, p.amount, 'booking'::text AS src, pb.branch_id, p.created_at AS at FROM public.payments p JOIN public.bookings pb ON pb.id = p.booking_id, w
     WHERE pb.branch_id = ANY (p_branches) AND p.created_at >= w.d0 AND p.created_at < w.d1
    UNION ALL
    SELECT COALESCE(sp.payment_mode, ps.payment_mode), COALESCE(sp.amount, ps.total_amount), 'product', ps.branch_id, COALESCE(sp.created_at, ps.created_at)
      FROM public.product_sales ps LEFT JOIN public.product_sale_payments sp ON sp.sale_id = ps.id, w
     WHERE ps.branch_id = ANY (p_branches) AND ps.created_at >= w.d0 AND ps.created_at < w.d1
    UNION ALL
    SELECT vp.payment_mode, vp.amount, 'voucher', v.branch_id, vp.created_at FROM public.voucher_payments vp JOIN public.vouchers v ON v.id = vp.voucher_id
     WHERE v.branch_id = ANY (p_branches) AND v.issued_date = p_day
    UNION ALL
    SELECT COALESCE(mt.payment_mode, 'Cash'), mt.amount, 'membership', mt.branch_id, mt.created_at FROM public.membership_transactions mt, w
     WHERE mt.kind = 'deposit' AND mt.voucher_payment_id IS NULL AND mt.branch_id = ANY (p_branches) AND mt.created_at >= w.d0 AND mt.created_at < w.d1
    UNION ALL
    SELECT pt.payment_mode, pt.amount, 'package', pt.branch_id, pt.created_at FROM public.package_tenders pt
     WHERE pt.branch_id = ANY (p_branches) AND pt.issued_date = p_day
  ) x WHERE public._dashboard_canon_mode(x.payment_mode) NOT IN (SELECT m FROM skip) AND x.amount <> 0;
$function$;

CREATE OR REPLACE FUNCTION public._dashboard_refund_rows(p_branches uuid[], p_day date)
 RETURNS TABLE(amount numeric, branch_id uuid, at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH w AS (SELECT p_day::timestamp AT TIME ZONE 'Asia/Kathmandu' AS d0, (p_day + 1)::timestamp AT TIME ZONE 'Asia/Kathmandu' AS d1)
  SELECT rf.amount, rb.branch_id, rf.created_at FROM public.payment_refunds rf JOIN public.bookings rb ON rb.id = rf.booking_id, w
   WHERE rb.branch_id = ANY (p_branches) AND rf.created_at >= w.d0 AND rf.created_at < w.d1
  UNION ALL
  SELECT COALESCE(sp.amount, ps.total_amount), ps.branch_id, ps.refunded_at FROM public.product_sales ps LEFT JOIN public.product_sale_payments sp ON sp.sale_id = ps.id, w
   WHERE ps.branch_id = ANY (p_branches) AND ps.refunded_at >= w.d0 AND ps.refunded_at < w.d1
     AND public._dashboard_canon_mode(COALESCE(sp.payment_mode, ps.payment_mode)) NOT IN ('Membership', 'ReferralWallet', 'VoucherWallet', 'ReferralVoucher', 'SessionPackage');
$function$;

-- Cash twin of _dashboard_refund_rows (migration 398's body): every CASH product refund leaves the drawer on its refund day, same-day ones too,
-- and older sales without product_sale_payments rows use product_sales.payment_mode / total_amount. Without this, cash expected kept a same-day refund.
CREATE OR REPLACE FUNCTION public._dashboard_cash_refund_rows(p_branches uuid[], p_day date)
 RETURNS TABLE(amount numeric, branch_id uuid, at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH w AS (SELECT p_day::timestamp AT TIME ZONE 'Asia/Kathmandu' AS d0, (p_day + 1)::timestamp AT TIME ZONE 'Asia/Kathmandu' AS d1)
  SELECT rf.cash_amount, rb.branch_id, rf.created_at FROM public.payment_refunds rf JOIN public.bookings rb ON rb.id = rf.booking_id, w
   WHERE rb.branch_id = ANY (p_branches) AND rf.created_at >= w.d0 AND rf.created_at < w.d1 AND rf.cash_amount > 0
  UNION ALL
  SELECT COALESCE(sp.amount, ps.total_amount), ps.branch_id, ps.refunded_at FROM public.product_sales ps LEFT JOIN public.product_sale_payments sp ON sp.sale_id = ps.id, w
   WHERE ps.branch_id = ANY (p_branches) AND ps.refunded_at >= w.d0 AND ps.refunded_at < w.d1
     AND public._dashboard_canon_mode(COALESCE(sp.payment_mode, ps.payment_mode)) = 'Cash';
$function$;

-- Business health: late-cancel fees in Sales, vouchers by issue date, product refunds on the refund day (migration 444's function with those edits)
CREATE OR REPLACE FUNCTION public._rbh_period(p_org uuid, p_ids uuid[], p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  d0 timestamptz := p_from::timestamp AT TIME ZONE 'Asia/Kathmandu';
  d1 timestamptz := (p_to + 1)::timestamp AT TIME ZONE 'Asia/Kathmandu';
  v_prepaid text[] := ARRAY['Membership', 'SessionPackage', 'VoucherWallet', 'ReferralWallet', 'ReferralVoucher'];
  v_refunds numeric; v_prod_refunds numeric; v_prod_rin numeric; v_prod numeric; v_delivered numeric; v_sales numeric;
  v_use_mem numeric; v_use_pkg numeric; v_use_vch numeric; v_use_oth numeric; v_use numeric; v_prod_wallet numeric;
  v_sold_mem numeric; v_sold_vch numeric; v_sold_pkg numeric; v_sold numeric;
  v_cash numeric; v_card numeric; v_qr numeric; v_other numeric; v_cash_in numeric;
  v_notpaid numeric; v_overpaid numeric; v_refunded_delivered numeric; v_before numeric; v_earlier numeric; v_advance numeric; v_other_net numeric; v_refunds_line numeric;
  v_made int; v_active int; v_completed int; v_open int; v_cancelled int; v_noshow int;
  v_rows jsonb; v_booked int; v_working int; v_custs int; v_ret int; v_top_name text; v_top_share numeric;
BEGIN
  SELECT COALESCE(sum(rf.amount), 0) INTO v_refunds
    FROM public.payment_refunds rf JOIN public.bookings b ON b.id = rf.booking_id
   WHERE b.branch_id = ANY (p_ids) AND rf.created_at >= d0 AND rf.created_at < d1;
  SELECT COALESCE(sum(ps.total_amount), 0) INTO v_prod
    FROM public.product_sales ps
   WHERE ps.branch_id = ANY (p_ids) AND ps.refunded_at IS NULL AND ps.created_at >= d0 AND ps.created_at < d1;

  -- Product refunds paid back in the period (cash rule: out on the day it was paid back), same rows as _dashboard_refund_rows
  SELECT COALESCE(sum(COALESCE(sp.amount, ps.total_amount)), 0) INTO v_prod_refunds
    FROM public.product_sales ps LEFT JOIN public.product_sale_payments sp ON sp.sale_id = ps.id
   WHERE ps.branch_id = ANY (p_ids) AND ps.refunded_at >= d0 AND ps.refunded_at < d1
     AND public._dashboard_canon_mode(COALESCE(sp.payment_mode, ps.payment_mode)) NOT IN ('Membership', 'ReferralWallet', 'VoucherWallet', 'ReferralVoucher', 'SessionPackage');

  -- Money taken in the period for products sold in it and refunded since: cash in, but never Sales (bridge line "products sold and refunded")
  SELECT COALESCE(sum(COALESCE(sp.amount, ps.total_amount)), 0) INTO v_prod_rin
    FROM public.product_sales ps LEFT JOIN public.product_sale_payments sp ON sp.sale_id = ps.id
   WHERE ps.branch_id = ANY (p_ids) AND ps.refunded_at IS NOT NULL AND ps.created_at >= d0 AND ps.created_at < d1
     AND public._dashboard_canon_mode(COALESCE(sp.payment_mode, ps.payment_mode)) NOT IN ('Membership', 'ReferralWallet', 'VoucherWallet', 'ReferralVoucher', 'SessionPackage');

  -- Services delivered: Completed bookings dated in the period at their final price less refunds on them, plus the payments kept on No Show
  -- bookings dated in the period. The same per-booking rows feed the bridge lines below, so Sales and the bridge cannot drift apart.
  SELECT COALESCE(jsonb_agg(to_jsonb(r)), '[]'::jsonb) INTO v_rows FROM (
    SELECT b.id, b.status::text AS st, b.date AS dt, b.final_amount AS final,
           COALESCE(pp.pay, 0) AS pay, COALESCE(pp.bef, 0) AS bef, COALESCE(pp.inp, 0) AS inp,
           COALESCE(pp.pm, 0) AS pm, COALESCE(pp.pk, 0) AS pk, COALESCE(pp.pv, 0) AS pv, COALESCE(pp.po, 0) AS po,
           COALESCE(rr.thru, 0) AS ref_thru, COALESCE(rr.inn, 0) AS ref_in, COALESCE(NULLIF(b.service_name_snapshot, ''), 'Other') AS svc
      FROM public.bookings b
      LEFT JOIN LATERAL (
        SELECT sum(p.amount) AS pay,
               sum(p.amount) FILTER (WHERE NOT (public._dashboard_canon_mode(p.payment_mode) = ANY (v_prepaid)) AND p.created_at < d0) AS bef,
               sum(p.amount) FILTER (WHERE NOT (public._dashboard_canon_mode(p.payment_mode) = ANY (v_prepaid)) AND p.created_at >= d0) AS inp,
               sum(p.amount) FILTER (WHERE public._dashboard_canon_mode(p.payment_mode) = 'Membership') AS pm,
               sum(p.amount) FILTER (WHERE public._dashboard_canon_mode(p.payment_mode) = 'SessionPackage') AS pk,
               sum(p.amount) FILTER (WHERE public._dashboard_canon_mode(p.payment_mode) = 'VoucherWallet') AS pv,
               sum(p.amount) FILTER (WHERE public._dashboard_canon_mode(p.payment_mode) = ANY (v_prepaid) AND public._dashboard_canon_mode(p.payment_mode) NOT IN ('Membership', 'SessionPackage', 'VoucherWallet')) AS po
          FROM public.payments p WHERE p.booking_id = b.id AND p.created_at < d1) pp ON true
      LEFT JOIN LATERAL (
        SELECT sum(rf.amount) AS thru, sum(rf.amount) FILTER (WHERE rf.created_at >= d0) AS inn
          FROM public.payment_refunds rf WHERE rf.booking_id = b.id AND rf.created_at < d1) rr ON true
     WHERE b.branch_id = ANY (p_ids)
       AND ((b.date >= p_from AND b.date <= p_to AND (b.status::text IN ('Completed', 'No Show') OR (b.status::text = 'Cancelled' AND COALESCE(pp.pay, 0) > 0)))
            OR EXISTS (SELECT 1 FROM public.payments p WHERE p.booking_id = b.id AND p.created_at >= d0 AND p.created_at < d1)
            OR EXISTS (SELECT 1 FROM public.payment_refunds rf WHERE rf.booking_id = b.id AND rf.created_at >= d0 AND rf.created_at < d1))
  ) r;

  WITH k AS (
    SELECT t.*, (t.st = 'Completed' AND t.dt >= p_from AND t.dt <= p_to) AS is_c, (t.st = 'No Show' AND t.dt >= p_from AND t.dt <= p_to) AS is_n,
           (t.st = 'Cancelled' AND t.dt >= p_from AND t.dt <= p_to) AS is_x,
           t.final - t.pay AS s
      FROM jsonb_to_recordset(v_rows) AS t(id uuid, st text, dt date, final numeric, pay numeric, bef numeric, inp numeric, pm numeric, pk numeric, pv numeric, po numeric, ref_thru numeric, ref_in numeric, svc text)
  )
  SELECT
    COALESCE(sum(final - ref_thru) FILTER (WHERE is_c), 0) + COALESCE(sum(pay) FILTER (WHERE is_n), 0) + COALESCE(sum(pay - ref_thru) FILTER (WHERE is_x), 0),
    COALESCE(sum(GREATEST(s, 0)) FILTER (WHERE is_c), 0),
    COALESCE(sum(GREATEST(-s, 0)) FILTER (WHERE is_c), 0),
    COALESCE(sum(bef) FILTER (WHERE is_c OR is_n OR is_x), 0),
    COALESCE(sum(inp) FILTER (WHERE st IN ('Completed', 'No Show') AND NOT is_c AND NOT is_n AND dt < p_from), 0),
    COALESCE(sum(inp) FILTER (WHERE st <> 'Cancelled' AND NOT is_c AND NOT is_n AND NOT (st IN ('Completed', 'No Show') AND dt < p_from)), 0),
    COALESCE(sum(inp - ref_in) FILTER (WHERE st = 'Cancelled' AND NOT is_x), 0),
    COALESCE(sum(ref_in) FILTER (WHERE st <> 'Cancelled' OR is_x), 0),
    COALESCE(sum(pm) FILTER (WHERE is_c OR is_n OR is_x), 0), COALESCE(sum(pk) FILTER (WHERE is_c OR is_n OR is_x), 0),
    COALESCE(sum(pv) FILTER (WHERE is_c OR is_n OR is_x), 0), COALESCE(sum(po) FILTER (WHERE is_c OR is_n OR is_x), 0),
    COALESCE(sum(ref_thru) FILTER (WHERE is_c OR is_x), 0)
    INTO v_delivered, v_notpaid, v_overpaid, v_before, v_earlier, v_advance, v_other_net, v_refunds_line, v_use_mem, v_use_pkg, v_use_vch, v_use_oth, v_refunded_delivered
    FROM k;
  v_sales := v_delivered + v_prod;
  v_refunds_line := v_refunds_line + v_prod_refunds;

  -- Paid from prepaid: the prepaid-mode payments above (on the period's delivered bookings) + wallet-mode product payments in the period.
  SELECT v_use_mem + COALESCE(sum(amount) FILTER (WHERE mode = 'Membership'), 0), v_use_pkg + COALESCE(sum(amount) FILTER (WHERE mode = 'SessionPackage'), 0),
         v_use_vch + COALESCE(sum(amount) FILTER (WHERE mode = 'VoucherWallet'), 0),
         v_use_oth + COALESCE(sum(amount) FILTER (WHERE mode NOT IN ('Membership', 'SessionPackage', 'VoucherWallet')), 0)
    INTO v_use_mem, v_use_pkg, v_use_vch, v_use_oth
    FROM (SELECT public._dashboard_canon_mode(COALESCE(pp.payment_mode, ps.payment_mode)) AS mode, COALESCE(pp.amount, ps.total_amount) AS amount
            FROM public.product_sales ps LEFT JOIN public.product_sale_payments pp ON pp.sale_id = ps.id
           WHERE ps.branch_id = ANY (p_ids) AND ps.refunded_at IS NULL AND ps.created_at >= d0 AND ps.created_at < d1
             AND public._dashboard_canon_mode(COALESCE(pp.payment_mode, ps.payment_mode)) = ANY (v_prepaid)) w;
  v_use := v_use_mem + v_use_pkg + v_use_vch + v_use_oth;

  -- Cash in, on its own: every real-mode money movement of the period (service payments, product payments, prepaid sold) less refunds paid out.
  WITH flows AS (
    SELECT 'svc'::text AS src, public._dashboard_canon_mode(p.payment_mode) AS mode, p.amount
      FROM public.payments p JOIN public.bookings b ON b.id = p.booking_id
     WHERE b.branch_id = ANY (p_ids) AND p.created_at >= d0 AND p.created_at < d1
    UNION ALL
    SELECT 'prod', public._dashboard_canon_mode(COALESCE(pp.payment_mode, ps.payment_mode)), COALESCE(pp.amount, ps.total_amount)
      FROM public.product_sales ps LEFT JOIN public.product_sale_payments pp ON pp.sale_id = ps.id
     WHERE ps.branch_id = ANY (p_ids) AND ps.created_at >= d0 AND ps.created_at < d1
    UNION ALL
    SELECT 'mem', COALESCE(mt.payment_mode, 'Cash'), mt.amount
      FROM public.membership_transactions mt
     WHERE mt.kind = 'deposit' AND mt.voucher_payment_id IS NULL AND mt.branch_id = ANY (p_ids) AND mt.created_at >= d0 AND mt.created_at < d1
    UNION ALL
    SELECT 'vch', COALESCE(vp.payment_mode, 'Cash'), vp.amount
      FROM public.voucher_payments vp JOIN public.vouchers vv ON vv.id = vp.voucher_id
     WHERE vv.branch_id = ANY (p_ids) AND vv.issued_date >= p_from AND vv.issued_date <= p_to
    UNION ALL
    SELECT 'pkg', pt.payment_mode, pt.amount
      FROM public.package_tenders pt
     WHERE pt.branch_id = ANY (p_ids) AND pt.issued_date >= p_from AND pt.issued_date <= p_to
  ), kind AS (
    SELECT f.*, (public._dashboard_canon_mode(f.mode) = ANY (v_prepaid)) AS is_prepaid,
           CASE WHEN public._dashboard_canon_mode(f.mode) = 'Cash' THEN 'cash'
                WHEN public._dashboard_canon_mode(f.mode) ILIKE '%card%' OR public._dashboard_canon_mode(f.mode) ILIKE 'visa%' OR public._dashboard_canon_mode(f.mode) ILIKE 'master%' THEN 'card'
                WHEN public._dashboard_canon_mode(f.mode) ILIKE 'fonepay%' OR public._dashboard_canon_mode(f.mode) ILIKE 'esewa%' OR public._dashboard_canon_mode(f.mode) ILIKE 'khalti%' OR public._dashboard_canon_mode(f.mode) ILIKE '%qr%' OR public._dashboard_canon_mode(f.mode) ILIKE 'mobilebanking%' THEN 'qr'
                ELSE 'other' END AS method
      FROM flows f
  )
  SELECT
    COALESCE(sum(amount) FILTER (WHERE src = 'mem' AND NOT is_prepaid), 0),
    COALESCE(sum(amount) FILTER (WHERE src = 'vch' AND NOT is_prepaid), 0),
    COALESCE(sum(amount) FILTER (WHERE src = 'pkg' AND NOT is_prepaid), 0),
    COALESCE(sum(amount) FILTER (WHERE NOT is_prepaid AND method = 'cash'), 0),
    COALESCE(sum(amount) FILTER (WHERE NOT is_prepaid AND method = 'card'), 0),
    COALESCE(sum(amount) FILTER (WHERE NOT is_prepaid AND method = 'qr'), 0),
    COALESCE(sum(amount) FILTER (WHERE NOT is_prepaid AND method = 'other'), 0)
    INTO v_sold_mem, v_sold_vch, v_sold_pkg, v_cash, v_card, v_qr, v_other
    FROM kind;
  v_sold := v_sold_mem + v_sold_vch + v_sold_pkg;
  v_cash_in := v_cash + v_card + v_qr + v_other - v_refunds - v_prod_refunds;

  SELECT count(*), count(*) FILTER (WHERE b.status <> 'Cancelled'), count(*) FILTER (WHERE b.status = 'Completed'),
         count(*) FILTER (WHERE b.status IN ('Pending', 'Confirmed', 'In-Progress')),
         count(*) FILTER (WHERE b.status = 'Cancelled'), count(*) FILTER (WHERE b.status = 'No Show')
    INTO v_made, v_active, v_completed, v_open, v_cancelled, v_noshow
    FROM public.bookings b
   WHERE b.branch_id = ANY (p_ids) AND b.date >= p_from AND b.date <= p_to;

  -- the service with the biggest share of services delivered
  SELECT t.svc, round(t.amt / NULLIF(v_delivered, 0), 3) INTO v_top_name, v_top_share
    FROM (SELECT k2.svc, sum(CASE WHEN k2.st = 'Completed' THEN k2.final - k2.ref_thru ELSE k2.pay END) AS amt
            FROM jsonb_to_recordset(v_rows) AS k2(id uuid, st text, dt date, final numeric, pay numeric, ref_thru numeric, svc text)
           WHERE k2.dt >= p_from AND k2.dt <= p_to AND k2.st IN ('Completed', 'No Show')
           GROUP BY k2.svc ORDER BY 2 DESC, 1 LIMIT 1) t;

  SELECT COALESCE(sum((EXTRACT(EPOCH FROM COALESCE(bt.end_time, b.end_time) - COALESCE(bt.start_time, b.start_time)) / 60)::int), 0)::int INTO v_booked
    FROM public.booking_therapists bt JOIN public.bookings b ON b.id = bt.booking_id
   WHERE b.branch_id = ANY (p_ids) AND b.date >= p_from AND b.date <= p_to AND b.status NOT IN ('Cancelled', 'No Show');

  SELECT COALESCE(sum(GREATEST(0, (EXTRACT(EPOCH FROM s.end_time - s.start_time) / 60)::int
           - COALESCE((SELECT sum((y->>'end_min')::int - (y->>'start_min')::int) FROM jsonb_array_elements(s.breaks) y), 0)
           - COALESCE((SELECT sum((y->>'end_min')::int - (y->>'start_min')::int) FROM jsonb_array_elements(s.off) y), 0))), 0)::int
    INTO v_working
    FROM unnest(p_ids) bid
         CROSS JOIN LATERAL public.therapist_shifts_for_range(bid, p_from, p_to) s
         JOIN public.therapists st ON st.id = s.therapist_id
   WHERE s.works AND s.start_time IS NOT NULL AND s.source IS DISTINCT FROM 'none' AND st.is_service_staff IS NOT FALSE;

  -- Return rate in ONE pass (ZNLY-370; was a correlated EXISTS per completed booking: ~3.2M buffer reads and ~3.3 s per call on prod).
  -- Same rule: customer key = customer_id, else phone (a customer_id booking never matches a phone-only one, and vice versa). A key counts as
  -- returning when one of its period days has an earlier Completed day within the 60 days before it, org-wide. Distinct (key, day) rows,
  -- then LAG gives each day's previous Completed day; same-day bookings never count as a return (the old rule was h.date < per.date).
  WITH h AS (
    SELECT COALESCE(b.customer_id::text, NULLIF(b.customer_phone, '')) AS ck, b.date AS d,
           bool_or(b.branch_id = ANY (p_ids) AND b.date >= p_from AND b.date <= p_to) AS inp
      FROM public.bookings b JOIN public.branches hb ON hb.id = b.branch_id
     WHERE hb.org_id = p_org AND b.status = 'Completed' AND b.date >= p_from - 60 AND b.date <= p_to
       AND COALESCE(b.customer_id::text, NULLIF(b.customer_phone, '')) IS NOT NULL
     GROUP BY 1, 2
  ), l AS (
    SELECT ck, d, inp, lag(d) OVER (PARTITION BY ck ORDER BY d) AS pd FROM h
  ), cust AS (
    SELECT ck, bool_or(pd IS NOT NULL AND pd >= d - 60) AS ret FROM l WHERE inp GROUP BY ck
  )
  SELECT count(*), count(*) FILTER (WHERE ret) INTO v_custs, v_ret FROM cust;

  RETURN jsonb_build_object(
    'sales', v_sales, 'service_sales', v_delivered, 'product_sales', v_prod, 'refunds', v_refunds,
    'paid_from_prepaid', v_use,
    'paid_from_prepaid_by', jsonb_build_object('membership', v_use_mem, 'package', v_use_pkg, 'voucher', v_use_vch, 'other', v_use_oth),
    'prepaid_sold', v_sold,
    'prepaid_sold_by', jsonb_build_object('membership', v_sold_mem, 'voucher', v_sold_vch, 'package', v_sold_pkg),
    'cash_in', v_cash_in,
    'bridge', jsonb_build_object('not_paid', v_notpaid, 'overpaid', v_overpaid, 'paid_before', v_before, 'earlier', v_earlier, 'advance', v_advance,
                                 'other', v_other_net, 'refunds', v_refunds_line, 'refunded_delivered', v_refunded_delivered, 'refunded_products', v_prod_rin),
    'by_method', jsonb_build_object('cash', v_cash, 'card', v_card, 'qr', v_qr, 'other', v_other),
    'top_service', CASE WHEN v_top_name IS NOT NULL THEN jsonb_build_object('name', v_top_name, 'share', v_top_share) END,
    'bookings', v_active, 'made', v_made, 'completed', v_completed, 'open', v_open, 'cancelled', v_cancelled, 'no_show', v_noshow,
    'avg_ticket', CASE WHEN v_completed > 0 THEN round(v_delivered / v_completed, 2) END,
    'busy', jsonb_build_object('booked_min', v_booked, 'working_min', v_working,
                               'share', CASE WHEN v_working > 0 THEN round(v_booked::numeric / v_working, 3) END),
    'return_rate', jsonb_build_object('customers', v_custs, 'returning', v_ret,
                                      'rate', CASE WHEN v_custs > 0 THEN round(v_ret::numeric / v_custs, 3) END));
END;
$function$;

REVOKE ALL ON FUNCTION public._sales_scope(uuid[]), public._sales_book(uuid[], date, date, boolean), public._sales_rows(uuid[], date, date),
  public._pay_rows(uuid[], date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_sales_rows(uuid[], date, date, text, text[], text[], uuid, text, int, int),
  public.get_sales_day(uuid[], date), public.get_payments_rows(uuid[], date, date, text, text[], text[], uuid, text, int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_sales_rows(uuid[], date, date, text, text[], text[], uuid, text, int, int),
  public.get_sales_day(uuid[], date), public.get_payments_rows(uuid[], date, date, text, text[], text[], uuid, text, int, int) TO authenticated;

INSERT INTO public.schema_migrations (version, name)
VALUES ('452', 'sales-finance-rpcs')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
