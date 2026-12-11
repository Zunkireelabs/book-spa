-- migration-498-safe-views-read-only.sql  (ZNLY-644)
--
-- Every *_safe view (migration 393, 491) is a definer view and auto-updatable, and Supabase's default privileges give
-- `authenticated` INSERT/UPDATE/DELETE on it. A write through the view runs as the view owner, past RLS: a restricted login
-- could UPDATE/DELETE payments, refunds, tips, notifications, customers and product sales of its branch.
-- The app only ever READS these views (src/lib/restrictedReads.js rewrites GET/HEAD only), so they become SELECT-only.
-- Same fix migration 491 already applied to waitlist_entries_safe. Listed from the catalog, so a view added later is covered
-- only when its own migration repeats the REVOKE (supabase/tests/znly-644.sql fails CI otherwise).
-- ROLLBACK: nothing to undo; re-granting write on these views would re-open the hole.

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE v text;
BEGIN
  FOR v IN SELECT c.relname FROM pg_class c
           WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('v', 'm') AND c.relname LIKE '%\_safe'
  LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', v);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', v);
  END LOOP;
END $$;

INSERT INTO public.schema_migrations (version, name) VALUES ('498', 'safe-views-read-only')
ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
