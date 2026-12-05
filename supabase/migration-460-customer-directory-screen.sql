-- Migration 460: customer_directory_screen: the Customers screen's first paint in ONE request (ZNLY-495, ADR section 2.5).
--
-- Before: customer_directory_summary + customer_directory_page (+ customer_duplicate_candidates) = 3 requests, and the heavy
-- customer_directory_rows CTE chain ran twice (about 300 ms each at Nuad scale). This function runs it ONCE and feeds the page, the summary
-- and the duplicates count from the same materialised rows:
--   { today, nowHM, total, rows, summary: { today, tabs, mix, spotlight, therapists, services }, duplicatesCount }
-- Arguments are exactly customer_directory_page's. Paging / filter / search afterwards keep calling customer_directory_page (the summary is org-wide
-- and independent of them, so the client keeps it). The duplicates LIST stays lazy (customer_duplicate_candidates, opened with its panel); only the
-- count is here: admin = every pair, manager = pairs touching their own branch, anyone else = null (the old client rule; the old RPC refused them).
--
-- The page and summary SQL below are the bodies of migration 419's customer_directory_page / _summary, unchanged. KEEP THEM IN STEP: 
-- supabase/tests/znly-495-customers.sql compares this function with the two originals row for row on varied arguments.
--
-- Restricted logins (own-only, hidden details or hidden prices) do not see Customers (owner decision, ADR 2.5): the screen is hidden for them,
-- and this function returns an empty object for them as the backstop (_screen_restricted(), migration 455), without running the scan.
--
-- SECURITY INVOKER (like 419): every read goes through the caller's RLS. customer_duplicate_candidates is the existing role-gated definer function;
-- it is only called for manager / admin. No table, policy, trigger or role change. Reads no waitlist or product_sale_payments table.
-- Idempotent. Reversible: DROP FUNCTION IF EXISTS public.customer_directory_screen(date, text, text, text, text, boolean, uuid, text, text, text, text, integer, integer, uuid, boolean);
BEGIN;

CREATE OR REPLACE FUNCTION public.customer_directory_screen(
  p_today date DEFAULT NULL, p_now_hm text DEFAULT NULL,
  p_search text DEFAULT NULL, p_tab text DEFAULT 'all', p_segment text DEFAULT NULL, p_no_member boolean DEFAULT false,
  p_therapist uuid DEFAULT NULL, p_service text DEFAULT NULL, p_last text DEFAULT NULL,
  p_sort text DEFAULT 'next', p_dir text DEFAULT NULL, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0,
  p_only_id uuid DEFAULT NULL, p_with_members boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public' SET work_mem TO '64MB' AS $$
SELECT CASE WHEN public._screen_restricted() THEN '{}'::jsonb ELSE (
WITH p AS (
  SELECT coalesce(p_today, (now() AT TIME ZONE 'Asia/Kathmandu')::date) AS today,
         coalesce(p_now_hm, to_char(now() AT TIME ZONE 'Asia/Kathmandu', 'HH24:MI')) AS hm,
         lower(btrim(coalesce(p_search, ''))) AS q
), r AS MATERIALIZED (
  SELECT r.*, p.today, p.q FROM customer_directory_rows((SELECT today FROM p), (SELECT hm FROM p), p_with_members) r CROSS JOIN p
), f AS (
  SELECT r.*,
    -- direction: the caller's, else the column's default (SORTS in utils/customerDirectory.js)
    coalesce(p_dir, CASE WHEN p_sort IN ('next', 'name') THEN 'asc' ELSE 'desc' END) AS dir
  FROM r
  WHERE (p_only_id IS NOT NULL AND r.id = p_only_id)
     OR (p_only_id IS NULL
      AND CASE coalesce(p_tab, 'all')
            WHEN 'in-spa' THEN r.in_spa WHEN 'upcoming' THEN r.next_date IS NOT NULL WHEN 'owes' THEN r.balance > 0
            WHEN 'members' THEN r.member WHEN 'vip' THEN (r.completed_visits >= 8 AND r.spent >= 25000) ELSE true END
      AND (p_segment IS NULL OR r.segment = p_segment)
      AND (NOT coalesce(p_no_member, false) OR NOT r.member)
      AND (p_therapist IS NULL OR p_therapist = ANY (r.therapist_ids))
      AND (p_service IS NULL OR p_service = ANY (r.services))
      AND (p_last IS NULL OR p_last = '' OR CASE p_last
            WHEN '30' THEN r.last_date IS NOT NULL AND r.today - r.last_date <= 30
            WHEN '90' THEN r.last_date IS NOT NULL AND r.today - r.last_date <= 90
            WHEN '180' THEN r.last_date IS NOT NULL AND r.today - r.last_date <= 180
            WHEN 'old' THEN r.last_date IS NOT NULL AND r.today - r.last_date > 180
            WHEN 'never' THEN r.last_date IS NULL ELSE true END)
      -- matchesSearch(): name or email contains the text; or, for a phone-looking query, the phone digits contain its digits
      AND (r.q = '' OR strpos(lower(coalesce(r.full_name, '')), r.q) > 0 OR strpos(lower(coalesce(r.email, '')), r.q) > 0
           OR (r.q ~ '^[0-9[:space:]+()-]+$' AND public._cd_phone_digits(r.q) <> ''
               AND strpos(public._cd_phone_digits(r.phone), public._cd_phone_digits(r.q)) > 0)))
), total AS (SELECT count(*)::int AS n FROM f), ranked AS (
  -- missing dates always sort last (either direction); ties fall back to name, then id so offset paging is stable
  SELECT f.*, row_number() OVER (ORDER BY
    CASE WHEN f.dir = 'asc' AND p_sort = 'next' THEN f.next_date::text || ' ' || f.next_time
         WHEN f.dir = 'asc' AND p_sort = 'last' THEN f.last_date::text END ASC NULLS LAST,
    CASE WHEN f.dir = 'desc' AND p_sort = 'next' THEN f.next_date::text || ' ' || f.next_time
         WHEN f.dir = 'desc' AND p_sort = 'last' THEN f.last_date::text END DESC NULLS LAST,
    CASE WHEN f.dir = 'asc' AND p_sort = 'spent' THEN f.spent WHEN f.dir = 'asc' AND p_sort = 'balance' THEN f.balance
         WHEN f.dir = 'asc' AND p_sort = 'visits' THEN f.completed_visits END ASC,
    CASE WHEN f.dir = 'desc' AND p_sort = 'spent' THEN f.spent WHEN f.dir = 'desc' AND p_sort = 'balance' THEN f.balance
         WHEN f.dir = 'desc' AND p_sort = 'visits' THEN f.completed_visits END DESC,
    CASE WHEN f.dir = 'desc' AND p_sort = 'name' THEN coalesce(f.full_name, '') END COLLATE public.cd_name_order DESC,
    coalesce(f.full_name, '') COLLATE public.cd_name_order ASC, f.id) AS rn
  FROM f
), pg AS (
  SELECT * FROM ranked ORDER BY rn
  LIMIT greatest(least(coalesce(p_limit, 25), 500), 1) OFFSET greatest(coalesce(p_offset, 0), 0)
)
, top_risk AS (
  SELECT * FROM r WHERE segment = 'at-risk' ORDER BY spent DESC, id LIMIT 1
), th AS (
  -- therapist options: one name per id (the first by booking id), sorted by name
  SELECT DISTINCT ON (b.therapist_id) b.therapist_id AS id, b.therapist_name_snapshot AS name
  FROM bookings b
  WHERE b.customer_id IS NOT NULL AND b.therapist_id IS NOT NULL AND coalesce(b.therapist_name_snapshot, '') <> ''
    AND b.branch_id IN (SELECT br.id FROM branches br WHERE br.org_id = get_user_org_id())
  ORDER BY b.therapist_id, b.id
)
, dup AS (
  SELECT CASE WHEN get_user_role() IN ('manager', 'admin') THEN
    (SELECT count(*)::int FROM customer_duplicate_candidates(get_user_org_id()) c
      WHERE get_user_role() = 'admin' OR c.branch_id_a = get_user_branch_id() OR c.branch_id_b = get_user_branch_id()) END AS n
)
SELECT jsonb_build_object(
  'today', (SELECT today FROM p), 'nowHM', (SELECT hm FROM p), 'total', (SELECT n FROM total),
  'rows', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', pg.id, 'fullName', coalesce(pg.full_name, ''), 'phone', coalesce(pg.phone, ''), 'email', coalesce(pg.email, ''),
      'gender', coalesce(pg.gender, ''), 'createdAt', pg.created_at, 'completedVisits', pg.completed_visits,
      'lastVisit', CASE WHEN pg.last_date IS NULL THEN NULL ELSE jsonb_build_object('date', pg.last_date, 'service', pg.last_service, 'therapist', pg.last_therapist) END,
      'nextBooking', CASE WHEN pg.next_date IS NULL THEN NULL ELSE jsonb_build_object('date', pg.next_date, 'time', pg.next_time, 'service', pg.next_service, 'therapist', pg.next_therapist) END,
      'inSpa', pg.in_spa, 'spent', pg.spent, 'balance', pg.balance, 'unpaidVisits', pg.unpaid_visits, 'lockedDue', pg.locked_due,
      'upcoming', pg.upcoming, 'deposit', pg.deposit, 'credit', pg.credit, 'stale', pg.stale, 'unclosed', pg.unclosed,
      'legacyBalance', pg.legacy_balance, 'usualTherapist', pg.usual_therapist, 'usualTherapistVisits', pg.usual_therapist_visits,
      'favouriteService', pg.favourite_service, 'vip', (pg.completed_visits >= 8 AND pg.spent >= 25000), 'member', pg.member,
      'segment', pg.segment, 'therapistIds', to_jsonb(pg.therapist_ids), 'services', to_jsonb(pg.services)) ORDER BY pg.rn) FROM pg), '[]'::jsonb),
  'summary', jsonb_build_object(
  'today', (SELECT today FROM p),
  'tabs', jsonb_build_object(
    'all', (SELECT count(*) FROM r), 'in-spa', (SELECT count(*) FROM r WHERE in_spa), 'upcoming', (SELECT count(*) FROM r WHERE next_date IS NOT NULL),
    'owes', (SELECT count(*) FROM r WHERE balance > 0), 'members', (SELECT count(*) FROM r WHERE member),
    'vip', (SELECT count(*) FROM r WHERE completed_visits >= 8 AND spent >= 25000)),
  'mix', jsonb_build_object(
    'new', (SELECT count(*) FROM r WHERE segment = 'new'), 'regular', (SELECT count(*) FROM r WHERE segment = 'regular'),
    'occasional', (SELECT count(*) FROM r WHERE segment = 'occasional'), 'at-risk', (SELECT count(*) FROM r WHERE segment = 'at-risk'),
    'lapsed', (SELECT count(*) FROM r WHERE segment = 'lapsed')),
  'spotlight', jsonb_build_object(
    'atRiskCount', (SELECT count(*) FROM r WHERE segment = 'at-risk'),
    'atRiskTop', (SELECT jsonb_build_object('fullName', coalesce(full_name, ''), 'usualTherapist', usual_therapist, 'favouriteService', favourite_service, 'spent', spent) FROM top_risk),
    'regularsNoMember', (SELECT count(*) FROM r WHERE segment = 'regular' AND NOT member),
    'before', (SELECT coalesce(sum(legacy_balance), 0) FROM r), 'now', (SELECT coalesce(sum(balance), 0) FROM r)),
  'therapists', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', name) ORDER BY name COLLATE "en-US-x-icu", id) FROM th), '[]'::jsonb),
  'services', coalesce((SELECT jsonb_agg(s ORDER BY s COLLATE "C") FROM (SELECT DISTINCT unnest(services) AS s FROM r) x), '[]'::jsonb)
),
  'duplicatesCount', (SELECT n FROM dup)
)
) END;
$$;

REVOKE ALL ON FUNCTION public.customer_directory_screen(date, text, text, text, text, boolean, uuid, text, text, text, text, integer, integer, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_directory_screen(date, text, text, text, text, boolean, uuid, text, text, text, text, integer, integer, uuid, boolean) TO authenticated;

INSERT INTO public.schema_migrations (version, name)
VALUES ('460', 'customer-directory-screen')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
