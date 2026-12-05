-- Migration 465: get_staff_profile / get_staff_profile_tab: the staff profile's first paint in ONE request (ZNLY-495 step 6, ADR 2.4, closes ZNLY-458).
--
-- Before: 30 distinct requests (69 raw) on every open: therapist, hours, overview slices (3 reads), revenue, attendance, hours inputs, shifts for the WHOLE
-- branch, closed days, pay (branch staff, comp, run items, payroll_home_bookings 709 ms for a whole branch-month, payroll_home_product_sales, finalized runs),
-- date changes, transfers, positions, service matrix (4), activity (2).
-- Now: get_staff_profile (everything the page draws on first paint, RAW rows in the old PostgREST shapes; the browser keeps every transform, so no rule is
-- ported) + get_staff_profile_tab for the two heavier sections (services matrix, activity feed). The page has no tabs (one scrolling page), so those two load
-- right after first paint = 3 requests instead of 30.
--
-- MONEY: no pay math here. `pay` carries only RAW INPUTS (branch staff names, comp row, last 5 run items, the paid bookings this branch pays for, the product
-- sales, the finalized runs); tallyBookingEarnings / computeCommissionParts / computeProductCommissionBase (shared with Payroll) do all arithmetic in JS.
--   pay          : admin only (users.role read here, never an argument). admin_viewer / manager / staff: NULL (today admin_viewer's earnings call errors because
--                  _can_manage_branch refuses it; that stays exactly as it is, ZNLY-510 is the owner's separate decision).
--   compensation : admin + admin_viewer, as today's page reads it (staff_compensation through RLS, active therapists only). Others NULL.
-- The existing DEFINER payroll_home_* stay untouched for Payroll. The reader here is SECURITY INVOKER and filters FIRST on the one therapist (or the referral
-- name), then applies the home-branch rule, so it is a few hundred rows instead of a whole branch-month.
--
-- _home_branch_on is the INVOKER SQL TWIN of therapist_home_on (definer, EXECUTE revoked from authenticated since 362/432, so an INVOKER function cannot call it).
-- Source of truth = therapist_home_on (migration 432). shortcut: SQL twin of therapist_home_on (definer, not callable by authenticated); merge into one source
-- if that helper is ever reopened. staff_transfers is read through the caller's RLS (own org), the same rows the definer sees for an admin.
-- Parity: supabase/tests/znly-495-staff-profile.sql compares both on every therapist x date incl. edge fixtures.
--
-- Access = what the old reads allowed: admin / admin_viewer (RLS: own org), manager only for a therapist at their own branch (users.branch_id) or one visiting
-- it today (therapists_at_branch, as findVisitWindowForManager). staff / anyone else: NULL. A manager can no longer get another branch's therapist data through this.
-- Restricted logins read bookings through bookings_safe (_screen_restricted), as every ZNLY-495 screen. plpgsql + SET plan_cache_mode = force_custom_plan
-- (a generic plan is 6x-1000x slower on big data). SECURITY INVOKER, search_path pinned, no table / policy / role / trigger change. Idempotent.
-- Reversible: DROP FUNCTION public.get_staff_profile(uuid, date, text), public.get_staff_profile_tab(uuid, text, jsonb), public._staff_profile_gate(uuid, date),
--   public._staff_profile_slices(uuid, date, date), public._staff_profile_pay_inputs(uuid, uuid, text), public._home_branch_on(uuid, timestamptz), public._js_trim_lower(text).
BEGIN;

-- JS `String(x).trim().toLowerCase()` as a prefilter for the referral-name match (tallyBookingEarnings does the real match in the browser; this only has to
-- never drop a row JS would keep, so it trims every whitespace JS trims).
CREATE OR REPLACE FUNCTION public._js_trim_lower(p text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT lower(regexp_replace(p, '^[[:space:] ﻿  -     　]+|[[:space:] ﻿  -     　]+$', '', 'g'));
$$;

CREATE OR REPLACE FUNCTION public._home_branch_on(p_therapist_id uuid, p_at timestamptz)
RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public' AS $$
  SELECT COALESCE(
    (SELECT st.to_branch_id FROM public.staff_transfers st
      WHERE st.therapist_id = p_therapist_id AND NOT st.is_return_leg AND (st.is_permanent OR st.revert_at IS NULL)
        AND ((st.effective_date + COALESCE(st.start_time, '00:00'::time)) AT TIME ZONE 'Asia/Kathmandu') <= p_at
      ORDER BY ((st.effective_date + COALESCE(st.start_time, '00:00'::time)) AT TIME ZONE 'Asia/Kathmandu') DESC, st.transferred_at DESC LIMIT 1),
    (SELECT st.from_branch_id FROM public.staff_transfers st
      WHERE st.therapist_id = p_therapist_id AND NOT st.is_return_leg AND (st.is_permanent OR st.revert_at IS NULL)
        AND ((st.effective_date + COALESCE(st.start_time, '00:00'::time)) AT TIME ZONE 'Asia/Kathmandu') > p_at
      ORDER BY ((st.effective_date + COALESCE(st.start_time, '00:00'::time)) AT TIME ZONE 'Asia/Kathmandu') ASC, st.transferred_at ASC LIMIT 1),
    (SELECT t.branch_id FROM public.therapists t WHERE t.id = p_therapist_id));
$$;
REVOKE ALL ON FUNCTION public._home_branch_on(uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._home_branch_on(uuid, timestamptz) TO authenticated;
REVOKE ALL ON FUNCTION public._js_trim_lower(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._js_trim_lower(text) TO authenticated;

-- Who may open this therapist's profile. Returns { therapist, visiting } or NULL (not allowed / not found / other org). p_today = the Nepal day (the visit window is "today").
CREATE OR REPLACE FUNCTION public._staff_profile_gate(p_therapist_id uuid, p_today date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan' AS $$
DECLARE
  v_role text := public.get_user_role();
  v_th public.therapists%ROWTYPE;
  v_own uuid;
  v_visit jsonb := NULL;
  b uuid;
  w record;
BEGIN
  IF v_role IS NULL OR v_role NOT IN ('admin', 'manager', 'admin_viewer') THEN RETURN NULL; END IF;
  SELECT * INTO v_th FROM public.therapists WHERE id = p_therapist_id;   -- RLS: own org
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_role = 'manager' THEN
    SELECT branch_id INTO v_own FROM public.users WHERE id = auth.uid();
    IF v_th.branch_id IS DISTINCT FROM v_own THEN
      FOR b IN SELECT x FROM (SELECT v_own AS x UNION SELECT branch_id FROM public.user_branches WHERE user_id = auth.uid()) q WHERE x IS NOT NULL LOOP
        SELECT r.* INTO w FROM public.therapists_at_branch(b, (p_today::timestamp AT TIME ZONE 'Asia/Kathmandu'), ((p_today + 1)::timestamp AT TIME ZONE 'Asia/Kathmandu')) r
         WHERE r.therapist_id = p_therapist_id AND r.role_here = 'visiting' LIMIT 1;
        IF FOUND THEN
          v_visit := jsonb_build_object('branchId', b, 'window', jsonb_build_object('from', w.window_from, 'to', w.window_to), 'transferId', w.transfer_id);
          EXIT;
        END IF;
      END LOOP;
      IF v_visit IS NULL THEN RETURN NULL; END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object('role', v_role, 'visiting', v_visit, 'therapist', jsonb_build_object(
    'id', v_th.id, 'name', v_th.name, 'gender', v_th.gender, 'specialties', v_th.specialties, 'position', v_th.position, 'is_service_staff', v_th.is_service_staff,
    'branch_id', v_th.branch_id, 'is_active', v_th.is_active, 'created_at', v_th.created_at, 'display_order', v_th.display_order, 'photo_url', v_th.photo_url,
    'bio', v_th.bio, 'experience_years', v_th.experience_years, 'rating', v_th.rating, 'phone', v_th.phone, 'address', v_th.address, 'city', v_th.city,
    'email', v_th.email, 'pronouns', v_th.pronouns));
END;
$$;
REVOKE ALL ON FUNCTION public._staff_profile_gate(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._staff_profile_gate(uuid, date) TO authenticated;

-- Every booking SLICE source for one person in [p_from, p_to] (not Cancelled / No Show): primary, shared (booking_therapists) or combo component, with the same
-- embeds the old three PostgREST reads returned. The browser still decides the slices. No money column except final_amount (as before); never base_share_amount.
CREATE OR REPLACE FUNCTION public._staff_profile_slices(p_therapist_id uuid, p_from date, p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan' AS $$
BEGIN
  RETURN (
  WITH r AS (SELECT public._screen_restricted() AS v),
  -- per-booking probe, not EXISTS: EXISTS is planned as a hashed subplan over ALL of this person's booking_therapists rows (every date), each paying booking_in_my_org() RLS
  base AS (
    SELECT b.id, b.booking_number, b.date, b.start_time, b.end_time, b.status, b.payment_status, b.final_amount, b.customer_name, b.therapist_id, b.service_id, b.service_name_snapshot
      FROM public.bookings b, r
     WHERE NOT r.v AND b.date >= p_from AND b.date <= p_to AND b.status NOT IN ('Cancelled', 'No Show')
       AND (b.therapist_id = p_therapist_id
            OR (SELECT true FROM public.booking_therapists bt WHERE bt.booking_id = b.id AND bt.therapist_id = p_therapist_id LIMIT 1)
            OR (SELECT true FROM public.booking_combo_items ci WHERE ci.booking_id = b.id AND ci.therapist_id = p_therapist_id LIMIT 1))
    UNION ALL
    SELECT b.id, b.booking_number, b.date, b.start_time, b.end_time, b.status, b.payment_status, b.final_amount, b.customer_name, b.therapist_id, b.service_id, b.service_name_snapshot
      FROM public.bookings_safe b, r
     WHERE r.v AND b.date >= p_from AND b.date <= p_to AND b.status NOT IN ('Cancelled', 'No Show')
       AND (b.therapist_id = p_therapist_id
            OR (SELECT true FROM public.booking_therapists bt WHERE bt.booking_id = b.id AND bt.therapist_id = p_therapist_id LIMIT 1)
            OR (SELECT true FROM public.booking_combo_items ci WHERE ci.booking_id = b.id AND ci.therapist_id = p_therapist_id LIMIT 1))
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', x.id, 'booking_number', x.booking_number, 'date', x.date, 'start_time', x.start_time, 'end_time', x.end_time, 'status', x.status,
    'payment_status', x.payment_status, 'final_amount', x.final_amount, 'customer_name', x.customer_name, 'therapist_id', x.therapist_id,
    'service_id', x.service_id, 'service_name_snapshot', x.service_name_snapshot,
    'booking_therapists', (SELECT COALESCE(jsonb_agg(jsonb_build_object('therapist_id', bt.therapist_id, 'start_time', bt.start_time, 'end_time', bt.end_time)), '[]'::jsonb)
                             FROM public.booking_therapists bt WHERE bt.booking_id = x.id),
    'booking_combo_items', (SELECT COALESCE(jsonb_agg(jsonb_build_object('therapist_id', ci.therapist_id, 'service_id', ci.service_id, 'start_time', ci.start_time,
                                                                         'end_time', ci.end_time, 'service', jsonb_build_object('name', s.name))), '[]'::jsonb)
                              FROM public.booking_combo_items ci LEFT JOIN public.services s ON s.id = ci.service_id WHERE ci.booking_id = x.id)
  )), '[]'::jsonb)
  FROM base x);
END;
$$;
REVOKE ALL ON FUNCTION public._staff_profile_slices(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._staff_profile_slices(uuid, date, date) TO authenticated;

-- The RAW inputs of this person's pay for the month (admin only; the caller checks). Same rows payroll_home_bookings / payroll_home_product_sales hand to the browser
-- for this person, minus everyone else's: filter on the person (or the referral name) first, then the home-branch rule.
CREATE OR REPLACE FUNCTION public._staff_profile_pay_inputs(p_therapist_id uuid, p_branch_id uuid, p_month text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan' AS $$
DECLARE
  v_first date := (p_month || '-01')::date;
  v_last date := ((p_month || '-01')::date + interval '1 month' - interval '1 day')::date;
  v_from timestamptz := ((p_month || '-01')::date::timestamp AT TIME ZONE 'Asia/Kathmandu');
  v_to timestamptz := (((p_month || '-01')::date + interval '1 month')::timestamp AT TIME ZONE 'Asia/Kathmandu');
  v_refund_from timestamptz := (((p_month || '-01')::date - interval '1 month')::timestamp AT TIME ZONE 'Asia/Kathmandu');
  v_org uuid := (SELECT org_id FROM public.branches WHERE id = p_branch_id);
  v_name_key text := (SELECT public._js_trim_lower(name) FROM public.therapists WHERE id = p_therapist_id);
BEGIN
  IF public.get_user_role() IS DISTINCT FROM 'admin' THEN RETURN NULL; END IF;   -- pay inputs are admin-only here too, whoever calls this directly
  RETURN jsonb_build_object(
    'staff', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) ORDER BY t.name, t.id), '[]'::jsonb)
                FROM public.therapists t WHERE t.branch_id = p_branch_id AND (t.is_active OR t.id = p_therapist_id)),
    'comp', (SELECT to_jsonb(c) FROM (SELECT monthly_salary, commission_rate, product_commission_rate FROM public.staff_compensation WHERE therapist_id = p_therapist_id) c),
    'run_items', (SELECT COALESCE(jsonb_agg(jsonb_build_object('net_pay', q.net_pay, 'payroll_runs', jsonb_build_object('period_month', q.period_month, 'status', q.status, 'branch_id', q.branch_id)) ORDER BY q.created_at DESC), '[]'::jsonb)
                    FROM (SELECT pi.net_pay, pi.created_at, pr.period_month, pr.status, pr.branch_id
                            FROM public.payroll_items pi JOIN public.payroll_runs pr ON pr.id = pi.payroll_run_id
                           WHERE pi.therapist_id = p_therapist_id ORDER BY pi.created_at DESC LIMIT 5) q),
    -- the person's own paid bookings + the paid bookings that name them as the referrer; the home-branch rule runs once per (therapist, day), not per row
    -- (null keys are left out: the browser only reads referred_by / referral_* when referred_by is set)
    'home_bookings', (WITH cand AS (SELECT b.therapist_id, b.date, b.final_amount, b.referred_by, b.referral_commission_type::text AS rct, b.referral_commission_value AS rcv
                                      FROM public.bookings b JOIN public.branches br ON br.id = b.branch_id
                                     WHERE b.status = 'Completed' AND b.payment_status = 'paid' AND b.date >= v_first AND b.date <= v_last AND b.therapist_id IS NOT NULL
                                       AND br.org_id = v_org
                                       AND (b.therapist_id = p_therapist_id OR (b.referred_by IS NOT NULL AND public._js_trim_lower(b.referred_by) = v_name_key))),
                           -- a therapist with no permanent move has one home (their current branch) on every date: that is the last branch of _home_branch_on, taken
                           -- straight (one lookup instead of one function call per day); only people who ever moved pay for the per-day rule
                           moved AS (SELECT t.therapist_id FROM (SELECT DISTINCT therapist_id FROM cand) t
                                      WHERE EXISTS (SELECT 1 FROM public.staff_transfers st WHERE st.therapist_id = t.therapist_id AND NOT st.is_return_leg AND (st.is_permanent OR st.revert_at IS NULL))),
                           homes AS (SELECT d.therapist_id, d.date,
                                            CASE WHEN d.therapist_id IN (SELECT therapist_id FROM moved)
                                                 THEN public._home_branch_on(d.therapist_id, ((d.date::timestamp) AT TIME ZONE 'Asia/Kathmandu'))
                                                 ELSE (SELECT t.branch_id FROM public.therapists t WHERE t.id = d.therapist_id) END AS h
                                       FROM (SELECT DISTINCT therapist_id, date FROM cand) d)
                      SELECT COALESCE(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('therapist_id', c.therapist_id, 'final_amount', c.final_amount, 'referred_by', c.referred_by,
                                    'referral_commission_type', c.rct, 'referral_commission_value', c.rcv))), '[]'::jsonb)
                        FROM cand c JOIN homes h ON h.therapist_id = c.therapist_id AND h.date = c.date WHERE h.h = p_branch_id),
    'product_sales', (SELECT COALESCE(jsonb_agg(jsonb_build_object('sold_by_therapist_id', ps.sold_by_therapist_id, 'total_amount', ps.total_amount, 'created_at', ps.created_at,
                                    'refunded_at', ps.refunded_at, 'earns_commission', p.earns_commission, 'branch_id', ps.branch_id)), '[]'::jsonb)
                        FROM public.product_sales ps JOIN public.branches br ON br.id = ps.branch_id LEFT JOIN public.products p ON p.id = ps.product_id
                       WHERE ps.sold_by_therapist_id = p_therapist_id AND br.org_id = v_org
                         AND ((ps.created_at >= v_from AND ps.created_at < v_to) OR (ps.refunded_at IS NOT NULL AND ps.refunded_at >= v_refund_from AND ps.refunded_at < v_to))
                         AND public._home_branch_on(ps.sold_by_therapist_id, ps.created_at) = p_branch_id),
    'finalized_runs', (SELECT COALESCE(jsonb_agg(jsonb_build_object('period_month', pr.period_month, 'finalized_at', pr.finalized_at)), '[]'::jsonb)
                         FROM public.payroll_runs pr WHERE pr.status = 'finalized' AND pr.branch_id = p_branch_id));
END;
$$;
REVOKE ALL ON FUNCTION public._staff_profile_pay_inputs(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._staff_profile_pay_inputs(uuid, uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_staff_profile(p_therapist_id uuid, p_today date, p_month text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan' AS $$
DECLARE
  v_gate jsonb := public._staff_profile_gate(p_therapist_id, p_today);
  v_th jsonb;
  v_role text;
  v_home uuid;
  v_branch uuid;                  -- the branch whose shifts / closed days the page shows: the one being visited, else the therapist's own
  v_week0 date := p_today - (extract(isodow FROM p_today)::int - 1);
  v_week6 date := p_today - (extract(isodow FROM p_today)::int - 1) + 6;
  v_month0 date := date_trunc('month', p_today)::date;
  v_last0 date := (date_trunc('month', p_today) - interval '1 month')::date;
  v_from date;
  v_to date;
  v_look date;
  v_active boolean;
  v_pay jsonb := NULL;
  v_comp jsonb := NULL;
  v_restricted boolean := public._screen_restricted();
BEGIN
  IF v_gate IS NULL THEN RETURN NULL; END IF;
  v_th := v_gate -> 'therapist';
  v_role := v_gate ->> 'role';
  v_home := (v_th ->> 'branch_id')::uuid;
  v_branch := COALESCE((v_gate -> 'visiting' ->> 'branchId')::uuid, v_home);
  v_active := (v_th ->> 'is_active')::boolean;
  v_from := LEAST(v_month0, v_week0);
  v_to := GREATEST(v_week6, p_today);
  v_look := GREATEST(v_week6, p_today + 8);

  -- as today's page reads it (fetchStaffCompensation): listed = the person is an active member of the branch; the rates are NULL when no row exists
  IF v_role IN ('admin', 'admin_viewer') THEN
    SELECT jsonb_build_object('listed', v_active, 'monthly_salary', c.monthly_salary, 'commission_rate', c.commission_rate, 'product_commission_rate', c.product_commission_rate)
      INTO v_comp FROM (SELECT NULL::numeric AS monthly_salary, NULL::numeric AS commission_rate, NULL::numeric AS product_commission_rate WHERE NOT EXISTS (SELECT 1 FROM public.staff_compensation WHERE therapist_id = p_therapist_id)
                        UNION ALL SELECT monthly_salary, commission_rate, product_commission_rate FROM public.staff_compensation WHERE therapist_id = p_therapist_id) c LIMIT 1;
  END IF;
  IF v_role = 'admin' AND NOT v_restricted AND (v_gate ->> 'visiting') IS NULL AND v_home IS NOT NULL THEN
    v_pay := public._staff_profile_pay_inputs(p_therapist_id, v_home, p_month);
  END IF;

  RETURN jsonb_build_object(
    'today', p_today, 'month', p_month,
    'therapist', v_th,
    'visiting', v_gate -> 'visiting',
    'branch_id', v_branch,
    'working_hours', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', w.id, 'therapist_id', w.therapist_id, 'day_of_week', w.day_of_week, 'start_time', w.start_time, 'end_time', w.end_time,
                          'is_day_off', w.is_day_off, 'therapist_working_hours_breaks',
                          (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name, 'start_time', k.start_time, 'end_time', k.end_time, 'sort_order', k.sort_order)), '[]'::jsonb)
                             FROM public.therapist_working_hours_breaks k WHERE k.working_hours_id = w.id))), '[]'::jsonb)
                        FROM public.therapist_working_hours w WHERE w.therapist_id = p_therapist_id),
    -- date changes of THIS person from the start of the month / week to 90 days ahead; the browser keeps the two old windows (hours inputs, the 90-day list) by date + branch
    'overrides', (SELECT COALESCE(jsonb_agg(jsonb_build_object('therapist_id', o.therapist_id, 'branch_id', o.branch_id, 'override_date', o.override_date, 'start_time', o.start_time,
                          'end_time', o.end_time, 'is_day_off', o.is_day_off, 'staff_roster_override_breaks',
                          (SELECT COALESCE(jsonb_agg(jsonb_build_object('name', k.name, 'start_time', k.start_time, 'end_time', k.end_time, 'sort_order', k.sort_order)), '[]'::jsonb)
                             FROM public.staff_roster_override_breaks k WHERE k.roster_override_id = o.id))), '[]'::jsonb)
                    FROM public.staff_roster_overrides o WHERE o.therapist_id = p_therapist_id AND o.override_date >= v_from AND o.override_date <= p_today + 90),
    'branch_positions', (SELECT COALESCE(jsonb_agg(DISTINCT t.position), '[]'::jsonb) FROM public.therapists t WHERE t.branch_id = v_home AND t.position IS NOT NULL),
    'slices', public._staff_profile_slices(p_therapist_id, v_last0, p_today),
    'revenue_rows', (SELECT COALESCE(jsonb_agg(jsonb_build_object('final_amount', b.final_amount, 'date', b.date)), '[]'::jsonb)
                       FROM (SELECT final_amount, date FROM public.bookings WHERE NOT v_restricted AND therapist_id = p_therapist_id AND status = 'Completed' AND payment_status = 'paid'
                                AND date >= v_month0 AND date <= p_today
                             UNION ALL
                             SELECT final_amount, date FROM public.bookings_safe WHERE v_restricted AND therapist_id = p_therapist_id AND status = 'Completed' AND payment_status = 'paid'
                                AND date >= v_month0 AND date <= p_today) b),
    'attendance', (SELECT COALESCE(jsonb_agg(jsonb_build_object('date', a.date, 'status', a.status, 'check_in_time', a.check_in_time, 'check_out_time', a.check_out_time)), '[]'::jsonb)
                     FROM public.therapist_attendance a WHERE a.therapist_id = p_therapist_id AND a.date >= v_from AND a.date <= v_to),
    'shifts', (SELECT COALESCE(jsonb_agg(to_jsonb(s)), '[]'::jsonb) FROM public.therapist_shifts_for_range(v_branch, v_week0, v_look) s WHERE s.therapist_id = p_therapist_id),
    'closed', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', m.id, 'block_date', m.block_date, 'recurrence_end_date', m.recurrence_end_date, 'recurrence_freq', m.recurrence_freq,
                          'description', m.description) ORDER BY m.block_date), '[]'::jsonb)
                 FROM public.manual_blocks m WHERE m.branch_id = v_branch AND NOT m.is_cancelled AND m.therapist_id IS NULL AND m.room_id IS NULL
                  AND m.start_time = '00:00:00' AND m.duration_minutes = 1440),
    'transfers', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', st.id, 'from_branch_id', st.from_branch_id, 'to_branch_id', st.to_branch_id, 'effective_date', st.effective_date,
                          'start_time', st.start_time, 'revert_at', st.revert_at, 'applied', st.applied, 'reverted', st.reverted, 'reverted_at', st.reverted_at,
                          'is_permanent', st.is_permanent, 'is_return_leg', st.is_return_leg, 'note', st.note, 'transferred_at', st.transferred_at,
                          'fromBranch', jsonb_build_object('name', fb.name), 'toBranch', jsonb_build_object('name', tb.name)) ORDER BY st.transferred_at DESC), '[]'::jsonb)
                    FROM public.staff_transfers st LEFT JOIN public.branches fb ON fb.id = st.from_branch_id LEFT JOIN public.branches tb ON tb.id = st.to_branch_id
                   WHERE st.therapist_id = p_therapist_id),
    'compensation', v_comp,
    'pay', v_pay);
END;
$$;
REVOKE ALL ON FUNCTION public.get_staff_profile(uuid, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_staff_profile(uuid, date, text) TO authenticated;

-- The two heavier sections. p_tab = 'services' (the matrix inputs, 90-day counts in SQL, this therapist's branch eligibility) or 'activity' (the change feed + the
-- date history started; p_args: filter, limit). get_therapist_activity / therapist_history_since are the existing definer readers (they check the role inside).
CREATE OR REPLACE FUNCTION public.get_staff_profile_tab(p_therapist_id uuid, p_tab text, p_args jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan' AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Kathmandu')::date;
  v_gate jsonb := public._staff_profile_gate(p_therapist_id, v_today);
  v_home uuid;
  v_restricted boolean := public._screen_restricted();
BEGIN
  IF v_gate IS NULL THEN RETURN NULL; END IF;
  v_home := (v_gate -> 'therapist' ->> 'branch_id')::uuid;
  IF p_tab = 'services' THEN
    RETURN jsonb_build_object(
      'services', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'duration_minutes', s.duration_minutes, 'price_npr', s.price_npr, 'category', s.category, 'is_active', s.is_active) ORDER BY s.name), '[]'::jsonb)
                     FROM public.services s WHERE s.is_active),
      'categories', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'display_order', c.display_order) ORDER BY c.display_order, c.name), '[]'::jsonb)
                       FROM public.service_categories c WHERE c.is_active),
      'eligibility', (SELECT COALESCE(jsonb_agg(jsonb_build_object('service_id', e.service_id, 'therapist_id', e.therapist_id)), '[]'::jsonb)
                        FROM public.service_therapists e JOIN public.therapists t ON t.id = e.therapist_id WHERE t.branch_id = v_home),
      'booked_90d', (SELECT COALESCE(jsonb_agg(jsonb_build_object('service_id', q.service_id, 'n', q.n)), '[]'::jsonb)
                       FROM (SELECT service_id, count(*) AS n FROM public.bookings
                              WHERE NOT v_restricted AND therapist_id = p_therapist_id AND date >= v_today - 90 AND status NOT IN ('Cancelled', 'No Show') GROUP BY service_id
                             UNION ALL
                             SELECT service_id, count(*) FROM public.bookings_safe
                              WHERE v_restricted AND therapist_id = p_therapist_id AND date >= v_today - 90 AND status NOT IN ('Cancelled', 'No Show') GROUP BY service_id) q));
  ELSIF p_tab = 'activity' THEN
    RETURN jsonb_build_object(
      'feed', (SELECT COALESCE(jsonb_agg(to_jsonb(f)), '[]'::jsonb)
                 FROM public.get_therapist_activity(p_therapist_id, COALESCE(p_args ->> 'filter', 'all'), LEAST(GREATEST(COALESCE((p_args ->> 'limit')::int, 50), 1), 200)) f),
      'since', public.therapist_history_since());
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.get_staff_profile_tab(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_staff_profile_tab(uuid, text, jsonb) TO authenticated;

INSERT INTO public.schema_migrations (version, name)
VALUES ('465', 'staff-profile-screen')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
