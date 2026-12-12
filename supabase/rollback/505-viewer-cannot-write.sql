-- Rollback of migration 505 (ZNLY-697). Not a migration: run by hand. Puts the viewer write hole back.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT c.relname FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND g.tgname = '_00_view_only' AND g.tgparentid = 0 LOOP
    EXECUTE format('DROP TRIGGER "_00_view_only" ON public.%I', t.relname);
  END LOOP;
END $$;
DROP FUNCTION IF EXISTS public.refuse_view_only();
DROP FUNCTION IF EXISTS public.view_only_exemptions();
DELETE FROM public.schema_migrations WHERE version = '505';
NOTIFY pgrst, 'reload schema';
COMMIT;
