-- Migration 550: fitness studios, Part 1 PR 5 -- get_classes_report(p_branch_ids, p_from, p_to), the numbers behind Reports > Classes.
-- Returns {"rows": [...]}, one row per instructor with a closed or cancelled class dated in the period (Nepal dates, both ends included).
--  * Access = get_report_therapist_performance (373): manager only their own branches; admin and admin_viewer the organisation's; staff gets an error.
--    Branches outside the caller's scope are dropped; none left -> {}. No session -> {}. An own-only login sees only its own row, as in get_class_sessions (549).
--  * A class counts for the instructor on it now, so a one-date change counts for the person who taught it. Courses and make-ups count like any class.
--  * classes, spots and the people columns: closed classes only. booked = came + no-shows; a late cancellation gave its place back and is counted on its own.
--  * cancelled = what the calendar shows as cancelled: dates left over after a class was stopped ("Class stopped") are not shown there and not counted here.
-- STABLE SECURITY DEFINER, read-only. Idempotent.
-- Applied: stage <pending> / prod <pending>.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.get_classes_report(p_branch_ids uuid[], p_from date, p_to date)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' SET plan_cache_mode TO 'force_custom_plan'
AS $f$
DECLARE
  v_role text;
  v_org  uuid;
  v_ids  uuid[];
  v_own  boolean := public.is_own_bookings_only();
  v_mine uuid := public.current_therapist_id();
BEGIN
  SELECT u.role::text, u.org_id INTO v_role, v_org FROM public.users u WHERE u.id = auth.uid();
  IF v_role IS NULL THEN RETURN '{}'::jsonb; END IF;
  IF v_role NOT IN ('manager', 'admin', 'admin_viewer') THEN
    RAISE EXCEPTION 'Reports are not available for your role' USING ERRCODE = '42501';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from >= 366 THEN
    RAISE EXCEPTION 'Invalid date range' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(array_agg(br.id), '{}') INTO v_ids
    FROM public.branches br
   WHERE br.org_id = v_org
     AND br.id = ANY (COALESCE(p_branch_ids, '{}'))
     AND (v_role IN ('admin', 'admin_viewer') OR br.id = ANY (public.get_user_branch_ids()));
  IF cardinality(v_ids) = 0 THEN RETURN '{}'::jsonb; END IF;

  RETURN jsonb_build_object('rows', COALESCE((
    WITH c AS (
      SELECT s.id, s.therapist_id, s.spots, s.status = 'closed' AS taught
        FROM public.class_sessions s
       WHERE s.branch_id = ANY (v_ids) AND s.date BETWEEN p_from AND p_to
         AND (s.status = 'closed' OR (s.status = 'cancelled' AND s.cancel_reason IS DISTINCT FROM 'Class stopped'))
         AND (NOT v_own OR s.therapist_id = v_mine)
    ), classes AS (
      SELECT therapist_id, count(*) FILTER (WHERE taught) AS classes, COALESCE(sum(spots) FILTER (WHERE taught), 0) AS spots,
             count(*) FILTER (WHERE NOT taught) AS cancelled
        FROM c GROUP BY therapist_id
    ), spot AS (
      SELECT c.therapist_id, b.status::text AS status,
             b.status IN ('Cancelled', 'No Show') AND b.cancellation_reason IS NOT DISTINCT FROM 'Late cancellation' AS late
        FROM c JOIN public.bookings b ON b.class_session_id = c.id
       WHERE c.taught
    ), people AS (
      SELECT therapist_id, count(*) FILTER (WHERE status <> 'Cancelled' AND NOT late) AS booked, count(*) FILTER (WHERE status = 'Completed') AS came,
             count(*) FILTER (WHERE status = 'No Show' AND NOT late) AS no_show, count(*) FILTER (WHERE late) AS late
        FROM spot GROUP BY therapist_id
    )
    SELECT jsonb_agg(jsonb_build_object('therapist_id', t.id, 'name', t.name, 'classes', k.classes, 'spots', k.spots,
             'booked', COALESCE(p.booked, 0), 'came', COALESCE(p.came, 0), 'no_show', COALESCE(p.no_show, 0),
             'late', COALESCE(p.late, 0), 'cancelled', k.cancelled) ORDER BY k.classes DESC, t.name, t.id)
      FROM classes k JOIN public.therapists t ON t.id = k.therapist_id LEFT JOIN people p USING (therapist_id)), '[]'::jsonb));
END $f$;
REVOKE ALL ON FUNCTION public.get_classes_report(uuid[], date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_classes_report(uuid[], date, date) TO authenticated;

INSERT INTO public.schema_migrations (version, name) VALUES ('550', 'classes-report') ON CONFLICT (version) DO NOTHING;
NOTIFY pgrst, 'reload schema';
COMMIT;
