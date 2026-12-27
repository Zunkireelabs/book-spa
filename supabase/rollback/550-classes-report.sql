-- Rollback of migration 550: drops get_classes_report and its ledger row so 550 can be applied again. No data is changed.
-- Roll back the app that calls it first.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP FUNCTION IF EXISTS public.get_classes_report(uuid[], date, date);
DELETE FROM public.schema_migrations WHERE version = '550';
COMMIT;
