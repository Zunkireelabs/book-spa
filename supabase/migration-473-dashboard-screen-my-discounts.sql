-- Migration 473 (ZNLY-544): get_dashboard_screen's needs.discounts = the discounts the caller can approve, by the header's rule
--   (fetchPendingDiscounts): discount_status pending AND discount_requested_to = auth.uid() AND is_locked = false, ANY date, in p_branch_ids.
-- Before: discounts were every pending-discount booking dated up to today (anyone's, locked too), while the header read its own list with the rule above:
--   on Overall the header's extra read duplicated this one. Now the header on Overall reuses these rows (same shared request as the Business view).
-- Unchanged: counts / total / by_branch / waiting / rows (a pending discount still "needs someone", whoever approves it), every other key.
-- Full copy of migration 464's get_dashboard_screen (the only definition); only the 'discounts' element differs. SECURITY INVOKER, search_path pinned.
-- Reversible: re-run migration 464's CREATE OR REPLACE FUNCTION public.get_dashboard_screen.

BEGIN;

CREATE OR REPLACE FUNCTION public.get_dashboard_screen(p_branch_ids uuid[], p_date date DEFAULT NULL, p_limit integer DEFAULT 50, p_now timestamptz DEFAULT NULL, p_with_needs boolean DEFAULT true)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan' AS $$
DECLARE
  v_now timestamptz := coalesce(p_now, now());
  v_today date := coalesce(p_date, (coalesce(p_now, now()) AT TIME ZONE 'Asia/Kathmandu')::date);
  v_lim integer := greatest(least(coalesce(p_limit, 50), 200), 1);
  v_needs jsonb;
  v_hours jsonb := NULL;
  v_first date := NULL;
BEGIN
  IF array_length(p_branch_ids, 1) = 1 THEN
    SELECT jsonb_build_object('open_time', br.open_time, 'close_time', br.close_time) INTO v_hours FROM branches br WHERE br.id = p_branch_ids[1];
    SELECT min(b.date) INTO v_first FROM bookings b WHERE b.branch_id = p_branch_ids[1];
  END IF;

  IF NOT p_with_needs THEN
    RETURN jsonb_build_object('today', v_today, 'hours', v_hours, 'first_booking_date', v_first, 'needs', NULL);   -- Front desk / My day: only the hours and the new-tenant date
  END IF;

  IF public._screen_restricted() THEN
    RETURN jsonb_build_object('today', v_today, 'hours', v_hours, 'first_booking_date', NULL, 'needs', '{}'::jsonb);
  END IF;

  WITH c0 AS MATERIALIZED (
    SELECT b.id, b.booking_number, b.branch_id, b.customer_name, b.date, b.start_time, b.end_time, b.created_at, b.final_amount, b.base_amount, b.discount_amount,
           b.discount_reason, b.status::text AS status, b.payment_status, b.discount_status::text AS discount_status, b.service_name_snapshot, b.discount_requested_by,
           (SELECT coalesce(sum(p.amount), 0) FROM payments p WHERE p.booking_id = b.id) AS paid,
           -- per-booking probe, not EXISTS (planned as a scan of every booking_therapists row with RLS on each); coalesce: has_staff feeds NOT p_has_staff, NULL would hide 'unassigned'
           coalesce((SELECT true FROM booking_therapists bt WHERE bt.booking_id = b.id LIMIT 1), false) AS has_staff
    FROM bookings b
    WHERE b.branch_id = ANY (p_branch_ids) AND b.date <= v_today
      AND (b.status IN ('Pending', 'Confirmed', 'In-Progress') OR (b.status = 'Completed' AND b.payment_status <> 'paid') OR b.discount_status = 'pending')
  ), c AS MATERIALIZED (
    SELECT c0.*, public._screen_need_kind(c0.status, c0.discount_status, c0.payment_status, c0.final_amount, c0.paid, c0.date, c0.start_time, c0.end_time, c0.created_at, c0.has_staff, v_now, v_today) AS kind
    FROM c0
  ), n AS MATERIALIZED (
    SELECT c.*, br.name AS branch_name,
      CASE WHEN c.kind IN ('discount', 'unconfirmed') THEN c.created_at
           WHEN c.kind = 'unassigned' THEN ((c.date + c.start_time) AT TIME ZONE 'Asia/Kathmandu')
           ELSE ((c.date + coalesce(c.end_time, c.start_time)) AT TIME ZONE 'Asia/Kathmandu') END AS since_ts
    FROM c JOIN branches br ON br.id = c.branch_id WHERE c.kind IS NOT NULL
  ), w AS MATERIALIZED (
    SELECT n.*, CASE WHEN n.since_ts IS NULL THEN 0 ELSE greatest(0, round(extract(epoch FROM (v_now - n.since_ts)) / 60))::int END AS wait_min,
           (extract(epoch FROM n.since_ts) * 1000)::bigint AS since_ms,
           CASE WHEN n.kind = 'owed' THEN greatest(coalesce(n.final_amount, 0) - n.paid, 0) END AS amount_due
    FROM n
  ), ranked AS (
    SELECT w.*, row_number() OVER (PARTITION BY w.kind ORDER BY w.wait_min DESC, w.date, w.start_time, w.id) AS rk FROM w WHERE w.kind IN ('owed', 'unconfirmed', 'unassigned', 'discount')
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM w),
    'counts', jsonb_build_object('discount', (SELECT count(*) FROM w WHERE kind = 'discount'), 'owed', (SELECT count(*) FROM w WHERE kind = 'owed'),
        'not_closed', (SELECT count(*) FROM w WHERE kind = 'not_closed'), 'unconfirmed', (SELECT count(*) FROM w WHERE kind = 'unconfirmed'), 'unassigned', (SELECT count(*) FROM w WHERE kind = 'unassigned')),
    'oldest_not_closed', (SELECT min(date) FROM w WHERE kind = 'not_closed'),
    'by_branch', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', x.branch_id, 'branch_name', x.branch_name, 'total', x.total, 'counts', x.counts) ORDER BY x.total DESC, x.branch_name) FROM (
        SELECT branch_id, branch_name, count(*) AS total, jsonb_build_object('discount', count(*) FILTER (WHERE kind = 'discount'), 'owed', count(*) FILTER (WHERE kind = 'owed'),
          'not_closed', count(*) FILTER (WHERE kind = 'not_closed'), 'unconfirmed', count(*) FILTER (WHERE kind = 'unconfirmed'), 'unassigned', count(*) FILTER (WHERE kind = 'unassigned')) AS counts
        FROM w GROUP BY branch_id, branch_name) x), '[]'::jsonb),
    'waiting', coalesce((SELECT jsonb_agg(jsonb_build_object('branch_id', y.branch_id, 'branch_name', y.branch_name, 'kind', y.kind, 'count', y.cnt, 'amount', y.amount, 'oldest_date', y.oldest,
        'since_ms', y.since_ms, 'max_wait_min', y.max_wait) ORDER BY y.branch_name, y.kind) FROM (
        SELECT branch_id, branch_name, kind, count(*) AS cnt, CASE WHEN kind = 'owed' THEN sum(amount_due) END AS amount, min(date) AS oldest, min(since_ms) AS since_ms, max(wait_min) AS max_wait
        FROM w WHERE kind IN ('owed', 'not_closed', 'unconfirmed', 'unassigned') GROUP BY branch_id, branch_name, kind) y), '[]'::jsonb),
    -- ZNLY-544: the discounts the CALLER can approve, by the header's rule (fetchPendingDiscounts): pending, routed to me, not locked, any date. Oldest first, cap 200.
    'discounts', coalesce((SELECT jsonb_agg(public._dashboard_screen_need_row(d.id, 'discount', (extract(epoch FROM d.created_at) * 1000)::bigint,
          greatest(0, round(extract(epoch FROM (v_now - d.created_at)) / 60))::int, NULL, NULL, br.name, d.discount_requested_by) ORDER BY d.created_at, d.id)
        FROM (SELECT b.id, b.branch_id, b.created_at, b.discount_requested_by FROM bookings b
               WHERE b.branch_id = ANY (p_branch_ids) AND b.discount_status = 'pending' AND b.discount_requested_to = auth.uid() AND b.is_locked = false
               ORDER BY b.created_at, b.id LIMIT 200) d JOIN branches br ON br.id = d.branch_id), '[]'::jsonb),
    'rows', coalesce((SELECT jsonb_agg(public._dashboard_screen_need_row(r.id, r.kind, r.since_ms, r.wait_min, r.amount_due, r.paid, r.branch_name, r.discount_requested_by) ORDER BY r.date, r.start_time, r.id)
        FROM ranked r WHERE r.kind <> 'discount' AND r.rk <= v_lim), '[]'::jsonb)
  ) INTO v_needs;

  RETURN jsonb_build_object('today', v_today, 'hours', v_hours, 'first_booking_date', v_first, 'needs', v_needs);
END;
$$;

REVOKE ALL ON FUNCTION public.get_dashboard_screen(uuid[], date, integer, timestamptz, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_dashboard_screen(uuid[], date, integer, timestamptz, boolean) TO authenticated;

INSERT INTO public.schema_migrations (version, name)
VALUES ('473', 'dashboard-screen-my-discounts')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
