-- Rollback of migration 552 (a private booking remembers its pack). Roll back the app first.
-- No money and no sessions are lost: only which pack the checkout would have started with.
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP FUNCTION IF EXISTS public.booking_planned_pack(uuid);
DROP FUNCTION IF EXISTS public.booking_plan_pack(uuid, uuid);
DROP FUNCTION IF EXISTS public.private_pay_options(uuid, uuid, uuid, date);
DROP FUNCTION IF EXISTS public._private_pack_left(uuid, uuid);
DROP TABLE IF EXISTS public.booking_pack_plans;
DELETE FROM public.schema_migrations WHERE version = '552';
NOTIFY pgrst, 'reload schema';
COMMIT;
