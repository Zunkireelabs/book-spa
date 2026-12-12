-- Migration 505 (ZNLY-697, security): a view-only admin (role admin_viewer) can never write.
-- Why: no write policy named the role, so RLS let a viewer create customers and move bookings, and SECURITY DEFINER RPCs skip RLS altogether.
-- How: one BEFORE INSERT / UPDATE / DELETE row trigger on every public table. It fires for direct REST writes AND inside every definer RPC
--   (auth.uid() is still the caller there), so no function body changes and no policy changes. anon, service_role, cron and SQL sessions have no
--   auth.uid() and pass straight through. Reads cost nothing.
-- Trigger name "_00_view_only": '_' sorts before every lowercase name, so it runs FIRST and nothing else does work before the refusal.
-- A NEW TABLE needs this line in its own migration (supabase/tests/znly-697.sql fails CI without it), or a reasoned row in the list below:
--   CREATE OR REPLACE TRIGGER "_00_view_only" BEFORE INSERT OR UPDATE OR DELETE ON public.<table> FOR EACH ROW EXECUTE FUNCTION public.refuse_view_only();
-- Idempotent. Rollback: supabase/rollback/505-viewer-cannot-write.sql.
-- Applied: stage - / prod -.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.refuse_view_only() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.users WHERE id = v_uid AND role = 'admin_viewer') THEN
      RAISE EXCEPTION 'VIEW_ONLY: View-only account: you can''t change this.' USING ERRCODE = 'insufficient_privilege';   -- HTTP 403, same code as an RLS refusal
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$fn$;
REVOKE ALL ON FUNCTION public.refuse_view_only() FROM PUBLIC, anon, authenticated;   -- only ever run as a trigger

-- The ONE list of exemptions. events = what a viewer is still refused on that table ('' = nothing).
CREATE OR REPLACE FUNCTION public.view_only_exemptions() RETURNS TABLE (table_name text, events text, why text)
LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $fn$
  VALUES
    ('notification_prefs', '', 'own rows only (RLS): the viewer''s own preferences'),
    ('notification_settings', '', 'own rows only (RLS): the viewer''s own settings'),
    ('insight_feedback', '', 'own rows only (RLS): dismiss / snooze a dashboard insight'),
    ('platform_notice_dismissals', '', 'own rows only (RLS): close a platform notice'),
    ('report_pin_attempts', '', 'the viewer unlocking Reports with the PIN writes here'),
    ('invoice_prints', '', 'print log: a viewer may print a bill that already exists'),
    ('invoice_print_counters', '', 'print log counter, same reason'),
    ('notifications', 'INSERT OR DELETE', 'a viewer marks their own notifications read (UPDATE is own-row)'),
    ('bill_links', 'INSERT OR DELETE', 'opening the public bill page updates the link; share and turn-off already refuse viewers')
$fn$;
REVOKE ALL ON FUNCTION public.view_only_exemptions() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE t record;
BEGIN
  FOR t IN
    SELECT c.relname, COALESCE(x.events, 'INSERT OR UPDATE OR DELETE') AS events
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN public.view_only_exemptions() x ON x.table_name = c.relname
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
      AND COALESCE(x.events, 'all') <> ''
    ORDER BY c.relname
  LOOP
    EXECUTE format('CREATE OR REPLACE TRIGGER "_00_view_only" BEFORE %s ON public.%I FOR EACH ROW EXECUTE FUNCTION public.refuse_view_only()', t.events, t.relname);
  END LOOP;
END $$;

INSERT INTO public.schema_migrations (version, name) VALUES ('505', 'viewer-cannot-write') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
