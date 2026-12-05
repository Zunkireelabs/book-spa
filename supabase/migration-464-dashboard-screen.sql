-- Migration 464: get_dashboard_screen: the Dashboard's "Needs action" + first-paint extras in ONE request, exact counts (ZNLY-495, ADR section 2.3; closes ZNLY-381).
--
-- Before: fetchNeeds read bookings three times with .limit(1000) each (open / owed / pending discount) and classified in the browser, so a branch with more than
-- 1,000 open rows silently lost the rest (ZNLY-381); fetchSetupState read the first booking; the branch hours were a third read.
-- Now one call returns, for the caller's branches (p_branch_ids, RLS-scoped):
--   today, hours (the single branch's open / close), first_booking_date (the new-tenant check),
--   needs: { total, counts{discount, owed, not_closed, unconfirmed, unassigned}, oldest_not_closed,
--            by_branch[{branch_id, branch_name, total, counts}],                      -- Business "Needs action" column
--            waiting[{branch_id, branch_name, kind, count, amount, oldest_date, since_ms, max_wait_min}],  -- Business "Waiting at branches" rows, aggregated
--            discounts[ rows ],                                                       -- the admin's pending discounts (all of them, cap 200)
--            rows[ top p_limit per kind of owed / unconfirmed / unassigned, longest wait first, shown in date / time order ] }  -- Branch lists, "N more" from counts
-- Every count is exact (no 1,000-row cap). A row has the shape fetchNeeds' rows had (booking columns + booking_therapists + payments + branches + requester) plus
-- kind, since (epoch ms), wait_min, amount_paid, amount_due (owed rows), branch_name: the numbers are lib/dashboardNeeds.needsOf's.
--
-- THE NEED RULE: _screen_need_kind() below takes the booking's COLUMNS and applies the one rule of lib/dashboardNeeds.classifyNeed (same order, same tests; JS twin) and of the existing
-- _dashboard_need_kind() (migration 368, SQL twin; left untouched). It could not simply CALL _dashboard_need_kind(): passing it a whole bookings row read under the caller's RLS crashes the
-- local Postgres backend (reproduced twice as role authenticated; fine as postgres). So this is a scalar-argument INVOKER copy, kept honest by supabase/tests/znly-495-dashboard.sql, which
-- compares it with _dashboard_need_kind() (as the owner role) AND with lib/dashboardNeeds.needsOf (scripts/znly-495-dashboard-golden.mjs) on fixtures for every kind and boundary.
-- p_with_needs false (Front desk, My day): only today, hours and first_booking_date, no scan of bookings.
-- Restricted logins (own-only, hidden details, hidden prices) never see these screens: the function returns an empty needs object for them (_screen_restricted(), migration 455).
-- Not here (kept as they are): get_dashboard / get_dashboard_insights (called in parallel by the client), the Front desk queue (its masked source needs the snapshot columns; own migration).
-- plpgsql + SET plan_cache_mode = force_custom_plan (see migration 462). SECURITY INVOKER, search_path pinned, no table / policy / role change. Idempotent.
-- Reversible: DROP FUNCTION public.get_dashboard_screen(uuid[], date, integer, timestamptz, boolean); DROP FUNCTION public._screen_need_kind(text, text, text, numeric, numeric, date, time, time, timestamptz, boolean, timestamptz, date); DROP FUNCTION public._dashboard_screen_need_row(uuid, text, bigint, integer, numeric, numeric, text, uuid);
BEGIN;

-- The "needs someone" rule on plain columns. NULL = nothing needed. Order: discount > owed > not_closed > unconfirmed > unassigned (classifyNeed / _dashboard_need_kind).
CREATE OR REPLACE FUNCTION public._screen_need_kind(p_status text, p_discount_status text, p_payment_status text, p_final numeric, p_paid numeric, p_date date, p_start time, p_end time, p_created timestamptz, p_has_staff boolean, p_now timestamptz, p_today date)
RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public' AS $$
  SELECT CASE
    WHEN p_discount_status = 'pending' THEN 'discount'
    WHEN p_status = 'Completed' AND p_payment_status <> 'paid' AND coalesce(p_final, 0) - p_paid > 0 THEN 'owed'
    WHEN p_status IN ('Pending', 'Confirmed', 'In-Progress') AND ((p_date + p_end) AT TIME ZONE 'Asia/Kathmandu') <= p_now THEN 'not_closed'
    WHEN p_status = 'Pending' AND p_created < p_now - interval '2 hours' THEN 'unconfirmed'
    WHEN p_date = p_today AND p_status IN ('Pending', 'Confirmed') AND ((p_date + p_start) AT TIME ZONE 'Asia/Kathmandu') > p_now AND NOT p_has_staff THEN 'unassigned'
  END;
$$;

-- One need row in the shape fetchNeeds' rows had (booking columns + embeds) plus the computed fields. Reads the booking through the caller's RLS.
CREATE OR REPLACE FUNCTION public._dashboard_screen_need_row(p_id uuid, p_kind text, p_since_ms bigint, p_wait integer, p_due numeric, p_paid numeric, p_branch_name text, p_requested_by uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public' AS $$
  SELECT jsonb_build_object(
    'id', b.id, 'booking_number', b.booking_number, 'branch_id', b.branch_id, 'customer_name', b.customer_name, 'date', b.date, 'start_time', b.start_time, 'end_time', b.end_time,
    'created_at', b.created_at, 'final_amount', b.final_amount, 'base_amount', b.base_amount, 'discount_amount', b.discount_amount, 'discount_reason', b.discount_reason,
    'status', b.status, 'payment_status', b.payment_status, 'discount_status', b.discount_status, 'service_name_snapshot', b.service_name_snapshot,
    'booking_therapists', coalesce((SELECT jsonb_agg(jsonb_build_object('therapist_id', bt.therapist_id)) FROM booking_therapists bt WHERE bt.booking_id = b.id), '[]'::jsonb),
    'payments', coalesce((SELECT jsonb_agg(jsonb_build_object('amount', pm.amount) ORDER BY pm.created_at, pm.id) FROM payments pm WHERE pm.booking_id = b.id), '[]'::jsonb),
    'branches', jsonb_build_object('name', p_branch_name),
    'requester', (SELECT jsonb_build_object('full_name', u.full_name) FROM users u WHERE u.id = p_requested_by),
    'branch_name', p_branch_name, 'kind', p_kind, 'since', p_since_ms, 'wait_min', p_wait)
    || CASE WHEN p_kind = 'owed' THEN jsonb_build_object('amount_paid', p_paid, 'amount_due', p_due) ELSE '{}'::jsonb END
  FROM bookings b WHERE b.id = p_id;
$$;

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
    'discounts', coalesce((SELECT jsonb_agg(public._dashboard_screen_need_row(r.id, r.kind, r.since_ms, r.wait_min, r.amount_due, r.paid, r.branch_name, r.discount_requested_by) ORDER BY r.wait_min DESC, r.id)
        FROM ranked r WHERE r.kind = 'discount' AND r.rk <= 200), '[]'::jsonb),
    'rows', coalesce((SELECT jsonb_agg(public._dashboard_screen_need_row(r.id, r.kind, r.since_ms, r.wait_min, r.amount_due, r.paid, r.branch_name, r.discount_requested_by) ORDER BY r.date, r.start_time, r.id)
        FROM ranked r WHERE r.kind <> 'discount' AND r.rk <= v_lim), '[]'::jsonb)
  ) INTO v_needs;

  RETURN jsonb_build_object('today', v_today, 'hours', v_hours, 'first_booking_date', v_first, 'needs', v_needs);
END;
$$;

REVOKE ALL ON FUNCTION public._screen_need_kind(text, text, text, numeric, numeric, date, time, time, timestamptz, boolean, timestamptz, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._screen_need_kind(text, text, text, numeric, numeric, date, time, time, timestamptz, boolean, timestamptz, date) TO authenticated;
REVOKE ALL ON FUNCTION public._dashboard_screen_need_row(uuid, text, bigint, integer, numeric, numeric, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._dashboard_screen_need_row(uuid, text, bigint, integer, numeric, numeric, text, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.get_dashboard_screen(uuid[], date, integer, timestamptz, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_dashboard_screen(uuid[], date, integer, timestamptz, boolean) TO authenticated;

INSERT INTO public.schema_migrations (version, name)
VALUES ('464', 'dashboard-screen')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
