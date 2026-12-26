-- Rollback of migration 545 (ZNLY-751): drops public_get_studio and its ledger row so 545 can be applied again. No data is changed.
-- Roll back the app (and a marketplace build) that calls it first.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP FUNCTION IF EXISTS public.public_get_studio(text);
DELETE FROM public.schema_migrations WHERE version = '545';
COMMIT;
