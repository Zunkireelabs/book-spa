-- Migration 501 (ZNLY-673): a paid or part-paid booking can be cancelled again. PROD FIX: goes to main ahead of release #583.
-- Depends on nothing newer than prod (migration 398's trigger body, 451's revoke). Applies the same on prod's state and stage's state.
-- Before (prod since 3 Dec, migration 451): every cancel of a paid / part-paid booking by a staff / manager / admin login (updateBookingStatus,
--   a direct table update) failed with 42501 "permission denied for function _dashboard_canon_mode": the refund trigger
--   handle_booking_cancellation_refund (398) is SECURITY INVOKER, and 451 revoked _dashboard_canon_mode from authenticated. 0 cancel refunds since.
-- Now:
--   1. handle_booking_cancellation_refund runs as definer (body unchanged = 398; search_path pinned, pg_temp last). The refund is a server action:
--      it no longer needs the caller's EXECUTE on _dashboard_canon_mode, and it sums EVERY payment of the booking, never only the ones the
--      caller's RLS shows. _dashboard_canon_mode keeps its revoke (it is only for server code).
--      This was the only break of its kind: supabase/tests/znly-673-catalog.sql checks the whole catalog for client-run code calling a function
--      the client cannot EXECUTE, and runs in CI so a later revoke cannot break a client path silently again.
--   2. payment_refunds becomes server-written only. Its one writer is the refund trigger (now definer); no app or edge-function path inserts
--      refunds directly. Before, any staff token could INSERT refund rows for its own org ("Staff can record own org payment refunds"), which
--      lowers the takings and the cash expected in the drawer. Reads are unchanged.
-- Idempotent. Rollback: ALTER FUNCTION public.handle_booking_cancellation_refund() SECURITY INVOKER SET search_path = public;
--   GRANT INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.payment_refunds TO anon, authenticated; re-create the policy below as
--   in the prod baseline; DELETE FROM public.schema_migrations WHERE version = '501';
-- Applied: stage - / prod -.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1 -------------------------------------------------------------------------------------------------------------------------------------------
ALTER FUNCTION public.handle_booking_cancellation_refund() SECURITY DEFINER SET search_path = public, pg_temp;

-- 2 -------------------------------------------------------------------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Staff can record own org payment refunds" ON public.payment_refunds;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.payment_refunds FROM anon, authenticated;

INSERT INTO public.schema_migrations (version, name) VALUES ('501', 'cancel-refund-definer') ON CONFLICT (version) DO NOTHING;

NOTIFY pgrst, 'reload schema';

COMMIT;
