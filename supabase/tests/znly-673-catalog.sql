-- ZNLY-673: permanent CI guard. FAILS when code a client role runs (authenticated / anon) calls a function that role cannot EXECUTE.
-- Why: migration 451 revoked _dashboard_canon_mode from authenticated while the INVOKER refund trigger still called it, so every staff cancel
-- of a paid booking failed on prod for 8 days (42501) and no test noticed. Any later revoke like that now fails this test instead.
-- What counts as "client-run code" (per role):
--   * SECURITY INVOKER functions in public the role may EXECUTE, and INVOKER trigger functions on tables the role may write (a grant for one of
--     the trigger's own events + RLS off or a permissive policy for that command), plus every INVOKER function those call (body scan, comments
--     and RAISE messages left out; a DEFINER callee runs as its owner, so the walk stops there);
--   * views in public the role may SELECT, RLS policies that apply to it, column defaults / CHECK constraints on tables it writes (pg_depend).
-- "Cannot EXECUTE" = no EXECUTE on the function, or no USAGE on its schema (public, private).
-- An unreachable call goes in the allowlist below WITH the reason. The self-test first proves the check finds a planted break.
--   psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/znly-673-catalog.sql      (one FAIL line per break; last line: ALL PASSED)
\set ON_ERROR_STOP on
BEGIN;
CREATE TEMP VIEW client_calls_blocked AS
WITH RECURSIVE roles AS (SELECT unnest(ARRAY['authenticated', 'anon']) AS r),
fn AS (
  SELECT p.oid, p.proname, n.nspname, p.prosecdef, p.prorettype = 'trigger'::regtype AS is_trg,
         regexp_replace(regexp_replace(p.prosrc, '--[^\n]*', '', 'g'), 'RAISE\s[^;]*;', '', 'gi') AS body   -- comments and RAISE messages are not calls
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('public', 'private') AND p.prokind = 'f'
),
blocked AS (   -- R: functions the role cannot run (no EXECUTE, or no USAGE on the schema)
  SELECT r.r, f.oid, f.proname, f.nspname FROM roles r, fn f
  WHERE NOT has_function_privilege(r.r, f.oid, 'EXECUTE') OR NOT has_schema_privilege(r.r, f.nspname, 'USAGE')
),
entry AS (     -- invoker code the role runs: functions it may call, and trigger functions on tables it may write
  SELECT r.r, f.oid, 'function' AS how FROM roles r JOIN fn f ON NOT f.prosecdef AND NOT f.is_trg AND f.nspname = 'public'
   AND has_function_privilege(r.r, f.oid, 'EXECUTE')
  UNION
  SELECT r.r, f.oid, 'trigger on ' || c.relname FROM roles r JOIN fn f ON NOT f.prosecdef AND f.is_trg
    JOIN pg_trigger t ON t.tgfoid = f.oid AND NOT t.tgisinternal JOIN pg_class c ON c.oid = t.tgrelid
   WHERE EXISTS (SELECT 1 FROM (VALUES ('INSERT', 'a', 4), ('UPDATE', 'w', 16), ('DELETE', 'd', 8)) AS op(priv, cmd, bit)   -- a write the role can make: grant + (no RLS or a policy for it)
                  WHERE t.tgtype & op.bit <> 0 AND has_table_privilege(r.r, c.oid, op.priv)
                    AND (NOT c.relrowsecurity OR EXISTS (SELECT 1 FROM pg_policy pol WHERE pol.polrelid = c.oid AND pol.polcmd IN (op.cmd, '*') AND pol.polpermissive
                         AND (0::oid = ANY (pol.polroles) OR (SELECT oid FROM pg_roles WHERE rolname = r.r) = ANY (pol.polroles)))))
),
calls AS (     -- body scan: caller oid -> callee oid
  SELECT a.oid AS caller, b.oid AS callee FROM fn a JOIN fn b ON a.oid <> b.oid
   AND a.body ~* (CASE WHEN b.nspname = 'public' THEN '(^|[^a-z0-9_.])(public\.)?' ELSE '(^|[^a-z0-9_.])' || b.nspname || '\.' END || b.proname || '\s*\(')
),
reach AS (     -- invoker code reached from an entry point (a definer callee switches to its owner, so the walk stops there)
  SELECT e.r, e.oid, e.how || ' ' || e.oid::regproc::text AS how FROM entry e
  UNION
  SELECT rc.r, c.callee, rc.how FROM reach rc JOIN calls c ON c.caller = rc.oid
    JOIN fn f ON f.oid = c.callee AND NOT f.prosecdef
   WHERE NOT EXISTS (SELECT 1 FROM blocked b WHERE b.r = rc.r AND b.oid = c.callee)
),
hits AS (
  SELECT rc.r, rc.how AS kind, rc.oid::regproc::text AS caller, b.nspname || '.' || b.proname AS blocked_fn
  FROM reach rc JOIN calls c ON c.caller = rc.oid JOIN blocked b ON b.r = rc.r AND b.oid = c.callee
  UNION ALL   -- views the role can read, policies that apply to it, defaults / checks on tables it writes
  SELECT r.r, 'view', v.oid::regclass::text, b.nspname || '.' || b.proname FROM roles r
    JOIN pg_depend d ON d.classid = 'pg_rewrite'::regclass JOIN pg_rewrite rw ON rw.oid = d.objid JOIN pg_class v ON v.oid = rw.ev_class
    JOIN blocked b ON b.r = r.r AND b.oid = d.refobjid
   WHERE has_table_privilege(r.r, v.oid, 'SELECT') AND v.relnamespace = 'public'::regnamespace
  UNION ALL
  SELECT r.r, 'policy ' || pol.polname, pol.polrelid::regclass::text, b.nspname || '.' || b.proname FROM roles r
    JOIN pg_depend d ON d.classid = 'pg_policy'::regclass JOIN pg_policy pol ON pol.oid = d.objid
    JOIN blocked b ON b.r = r.r AND b.oid = d.refobjid
   WHERE (0::oid = ANY (pol.polroles) OR (SELECT oid FROM pg_roles WHERE rolname = r.r) = ANY (pol.polroles))
  UNION ALL
  SELECT r.r, 'default', ad.adrelid::regclass::text, b.nspname || '.' || b.proname FROM roles r
    JOIN pg_depend d ON d.classid = 'pg_attrdef'::regclass JOIN pg_attrdef ad ON ad.oid = d.objid
    JOIN blocked b ON b.r = r.r AND b.oid = d.refobjid
   WHERE has_table_privilege(r.r, ad.adrelid, 'INSERT')
  UNION ALL
  SELECT r.r, 'check', con.conrelid::regclass::text, b.nspname || '.' || b.proname FROM roles r
    JOIN pg_depend d ON d.classid = 'pg_constraint'::regclass JOIN pg_constraint con ON con.oid = d.objid AND con.contype = 'c'
    JOIN blocked b ON b.r = r.r AND b.oid = d.refobjid
   WHERE has_table_privilege(r.r, con.conrelid, 'INSERT') OR has_table_privilege(r.r, con.conrelid, 'UPDATE')
)
SELECT DISTINCT r, kind, caller, blocked_fn FROM hits;

CREATE TEMP TABLE allow_blocked (r text, caller text, blocked_fn text, reason text);
INSERT INTO allow_blocked VALUES
  ('anon', 'booking_combo_items_from_request', 'public._combo_write_lines',
   'reached only when created_by IS NOT NULL and equals auth.uid(); anon has no uid, so the trigger raises COMBO_NOT_ALLOWED before the call'),
  ('anon', 'enforce_booking_column_guard', 'public.booking_implied_payment_status',
   'called only in the UPDATE branch; anon has no UPDATE policy on bookings (its INSERT fires the trigger and returns before the call)');

-- self-test: a planted revoked function, called by a client-run invoker function, a view and a policy, must all be found
SAVEPOINT plant;
CREATE FUNCTION public.zz673_server_only() RETURNS int LANGUAGE sql AS 'SELECT 1';
REVOKE ALL ON FUNCTION public.zz673_server_only() FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.zz673_client_fn() RETURNS int LANGUAGE plpgsql AS $f$ BEGIN RETURN public.zz673_server_only(); END $f$;
GRANT EXECUTE ON FUNCTION public.zz673_client_fn() TO authenticated;
CREATE VIEW public.zz673_v AS SELECT public.zz673_server_only() AS x;
GRANT SELECT ON public.zz673_v TO authenticated;
CREATE TABLE public.zz673_t (id int);
ALTER TABLE public.zz673_t ENABLE ROW LEVEL SECURITY;
CREATE POLICY zz673_p ON public.zz673_t FOR SELECT TO authenticated USING (public.zz673_server_only() = 1);
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM client_calls_blocked WHERE r = 'authenticated' AND blocked_fn = 'public.zz673_server_only'
     AND caller IN ('zz673_client_fn', 'zz673_v', 'zz673_t');
  ASSERT n = 3, 'self-test: the catalog check found ' || n || ' of 3 planted calls';
END $$;
ROLLBACK TO SAVEPOINT plant;

DO $$
DECLARE x record; n int := 0;
BEGIN
  FOR x IN SELECT h.* FROM client_calls_blocked h
            WHERE NOT EXISTS (SELECT 1 FROM allow_blocked a WHERE a.r = h.r AND a.caller = h.caller AND a.blocked_fn = h.blocked_fn)
            ORDER BY h.blocked_fn, h.caller, h.r LOOP
    n := n + 1;
    RAISE NOTICE 'FAIL % (%) calls % , which % cannot EXECUTE', x.caller, x.kind, x.blocked_fn, x.r;
  END LOOP;
  ASSERT n = 0, n || ' client-run call(s) to a function the client cannot EXECUTE: make the caller SECURITY DEFINER (server action), or grant the function back only if it is harmless, or allowlist it here with the reason';
END $$;
ROLLBACK;
SELECT 'ALL PASSED';
