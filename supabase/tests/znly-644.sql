-- ZNLY-644 (migration 498): every *_safe view is read-only for logins. Scratch / CI database only; one transaction, ROLLS BACK.
-- G1 is the CI guard: any view in public (definer or invoker, ZNLY-649) that grants a write to anon/authenticated fails the build.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE v text; n int;
BEGIN
  SELECT count(*) INTO n FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'v' AND relname LIKE '%\_safe';
  ASSERT n >= 8, 'G0 the *_safe views exist';
  FOR v IN SELECT c.relname FROM pg_class c
           WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('v', 'm')
             AND EXISTS (SELECT 1 FROM information_schema.role_table_grants g
                         WHERE g.table_schema = 'public' AND g.table_name = c.relname AND g.grantee IN ('anon', 'authenticated', 'PUBLIC')
                           AND g.privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'))
  LOOP
    RAISE EXCEPTION 'FAIL G1 view public.% is a view that grants a write to anon/authenticated: REVOKE ALL ... FROM PUBLIC, anon, authenticated; GRANT SELECT ... TO authenticated', v;
  END LOOP;
END $$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE v text; n int;
BEGIN
  FOR v IN SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'v' AND relname LIKE '%\_safe' LOOP
    BEGIN EXECUTE format('DELETE FROM public.%I', v); RAISE EXCEPTION 'FAIL W1 % DELETE allowed', v; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN EXECUTE format('UPDATE public.%I SET id = id', v); RAISE EXCEPTION 'FAIL W2 % UPDATE allowed', v; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    BEGIN EXECUTE format('INSERT INTO public.%I DEFAULT VALUES', v); RAISE EXCEPTION 'FAIL W3 % INSERT allowed', v; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    EXECUTE format('SELECT count(*) FROM public.%I', v) INTO n;   -- SELECT still works (RLS decides the rows)
  END LOOP;
END $$;
RESET ROLE;
SET LOCAL ROLE anon;
DO $$ DECLARE v text; BEGIN
  FOR v IN SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'v' AND relname LIKE '%\_safe' LOOP
    BEGIN EXECUTE format('SELECT count(*) FROM public.%I', v); RAISE EXCEPTION 'FAIL A1 anon reads %', v; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
END $$;
RESET ROLE;
SET LOCAL ROLE anon;   -- ZNLY-649: the signed-out booking page still reads prices
DO $$ BEGIN PERFORM 1 FROM public.services_with_offer_pricing LIMIT 1; END $$;
RESET ROLE;
\echo 'ZNLY-644 ALL PASSED'
ROLLBACK;
