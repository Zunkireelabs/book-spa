-- ZNLY-383 / ZNLY-386 equivalence gate (security-sensitive money visibility). Re-runnable, always ROLLBACK.
-- Run from the repo root against a LOCAL (or read-only-safe) DB:
--   psql "$DB" -v ON_ERROR_STOP=1 -v m444=1 [-v m445=1] -f scripts/perf/equivalence-payments-rls.sql
-- Per user, as role authenticated with that user's claims: count + md5 of the visible ids of payments, payment_refunds, bookings_safe,
-- BEFORE the migration(s), apply them in the same transaction, capture AFTER, print every difference, ROLLBACK.
-- Expected: 444 alone = zero differences. With 445: only admin_viewer (and multi-branch managers) gain refunds.
\set ON_ERROR_STOP on
BEGIN;

-- Seed (inside the transaction, rolled back): move a few paid bookings of the smoke org to its 2nd branch, give them a refund, and grant the
-- smoke manager that 2nd branch (so one manager has a multi-branch grant and the Sami's manager does not).
SET LOCAL session_replication_role = replica; -- seed only: skip the day-lock / immutability triggers
UPDATE public.bookings SET branch_id = 'f495ef5b-b8a7-470c-b81a-e022c7b27ead'
 WHERE id IN (SELECT b.id FROM public.bookings b JOIN public.payments p ON p.booking_id = b.id
              WHERE b.branch_id = 'b0000000-0000-0000-0000-000000000001' ORDER BY b.id LIMIT 8);
SET LOCAL session_replication_role = origin;
INSERT INTO public.payment_refunds (booking_id, org_id, amount, refunded_by, reason)
 SELECT b.id, '00000000-0000-0000-0000-000000000001', 1, 'a0000000-0000-0000-0000-0000000000a1', 'equivalence seed'
 FROM public.bookings b WHERE b.branch_id = 'f495ef5b-b8a7-470c-b81a-e022c7b27ead' ORDER BY b.id LIMIT 2;
-- cp7 org has no payments: give its 2 bookings one each, so 'restricted, own, sees prices' has rows to compare (one is the therapist's own).
INSERT INTO public.payments (booking_id, amount, payment_mode, recorded_by)
 SELECT b.id, 10, 'cash', (SELECT id FROM public.users WHERE email = 'admin@cp7.test')
 FROM public.bookings b JOIN public.branches br ON br.id = b.branch_id WHERE br.org_id = '55c57a39-0b33-4446-996c-ec9fb1e78cc6';
INSERT INTO public.user_branches (user_id, branch_id) VALUES
 ((SELECT id FROM public.users WHERE email = 'manager@smoke.test'), 'f495ef5b-b8a7-470c-b81a-e022c7b27ead');

CREATE TEMP TABLE eq_users (email text, label text);
INSERT INTO eq_users VALUES
 ('admin@smoke.test','admin'), ('viewer@smoke.test','admin_viewer'), ('manager@smoke.test','manager multi-branch (seeded grant)'),
 ('manager@samis.test','manager single-branch'), ('staff@smoke.test','staff'), ('restricted@smoke.test','restricted: own + hides prices/details'),
 ('pema@cp7.test','restricted: own, sees prices'), ('restricted@samis-import-qc.test','restricted: hides prices/details, all calendar'),
 ('admin@cp7zero.test','other org: empty org (sees none of ours)'), ('admin@cp7.test','other org: cp7 (sees only its own)');
CREATE TEMP TABLE eq_res (phase text, label text, rel text, n bigint, h text);
GRANT ALL ON eq_res TO authenticated;

CREATE FUNCTION pg_temp.eq_capture(p_phase text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE u record; r text; n bigint; h text;
BEGIN
  FOR u IN SELECT e.label, x.id FROM eq_users e JOIN public.users x ON x.email = e.email LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('sub', u.id, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    FOREACH r IN ARRAY ARRAY['payments','payment_refunds','bookings_safe'] LOOP
      EXECUTE format('SELECT count(*), coalesce(md5(string_agg(id::text, '','' ORDER BY id)), ''-'') FROM public.%I', r) INTO n, h;
      INSERT INTO eq_res VALUES (p_phase, u.label, r, n, h);
    END LOOP;
    RESET ROLE;
  END LOOP;
END $f$;

SELECT pg_temp.eq_capture('before');

\set mig444 `sed '/^BEGIN;$/d;/^COMMIT;$/d' supabase/migration-444-payments-rls-inline-access.sql`
SELECT :'mig444' \gexec
\if :{?m445}
\set mig445 `sed '/^BEGIN;$/d;/^COMMIT;$/d' supabase/migration-445-refunds-rls-follow-payments.sql`
SELECT :'mig445' \gexec
\endif

SELECT pg_temp.eq_capture('after');

\echo '== per role (before -> after; SAME / DIFF)'
SELECT b.label, b.rel, b.n AS n_before, a.n AS n_after, CASE WHEN b.h = a.h THEN 'SAME' ELSE 'DIFF' END AS verdict
FROM eq_res b JOIN eq_res a ON a.label = b.label AND a.rel = b.rel AND a.phase = 'after'
WHERE b.phase = 'before' ORDER BY b.label, b.rel;
\echo '== differences only'
SELECT b.label, b.rel, b.n AS n_before, a.n AS n_after
FROM eq_res b JOIN eq_res a ON a.label = b.label AND a.rel = b.rel AND a.phase = 'after'
WHERE b.phase = 'before' AND b.h IS DISTINCT FROM a.h ORDER BY b.label, b.rel;
ROLLBACK;
