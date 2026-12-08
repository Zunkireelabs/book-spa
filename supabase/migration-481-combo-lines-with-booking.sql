-- Migration 481 (ZNLY-570): an online combo booking and its lines are written in ONE statement, so a refused line never leaves a
--   booking without its lines.
--   Before: the customer page (/:orgSlug/book) inserted the booking, then called public_create_combo_booking_items in a second request.
--   When that refused (THERAPIST_NOT_ONLINE, THERAPIST_NOT_ELIGIBLE for a component service, availability / overlap of a line), the
--   booking stayed with no lines: no per-component split, the combo's flat price instead of the sum of its lines, the customer told "booked".
--   Now: the page sends the lines with the INSERT in bookings.combo_items_request. An AFTER INSERT trigger passes them to the existing,
--   unchanged public_create_combo_booking_items (all its checks and per-line pricing). Any refusal raises inside the INSERT, so the
--   booking, its lines, its booking_therapists row and its notification all roll back together.
--   Scope: only an anonymous online insert (created_by IS NULL) with the column set. Staff inserts can't set it (CHECK below refuses:
--   a staff combo writes its lines through createComboBookingItems, and a silently ignored request would be a stored lie).
--   The marketplace's public_create_booking never sets it, so it is unchanged. Neither RPC is changed.
--   combo_items_request stays as the record of what the customer asked for; it is never cleared (an UPDATE here would re-fire every
--   bookings UPDATE trigger). The RPC's own UPDATE of base_amount (sum of lines) is the same one the two-request flow already did.
--   Grants: anon / authenticated hold table-level INSERT on bookings (not column-level), so the new column needs no grant.
--   Accepted, unchanged behaviour: the customer row (create_customer_for_booking, its own request before the INSERT) survives a refusal,
--   exactly as for every other refused online booking (conflict, closed date, capacity...).
-- Idempotent: IF NOT EXISTS / CREATE OR REPLACE / DROP IF EXISTS. Rollback (manual): DROP TRIGGER trg_zz_booking_combo_items_from_request
--   ON public.bookings; DROP FUNCTION public.booking_combo_items_from_request(); ALTER TABLE public.bookings DROP COLUMN combo_items_request.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS combo_items_request jsonb;
COMMENT ON COLUMN public.bookings.combo_items_request IS
  'ZNLY-570: the combo lines an online customer asked for, written as booking_combo_items by trg_zz_booking_combo_items_from_request in the same INSERT. Record only; never read by the app.';

-- NOT VALID: every existing row has the new column NULL, so a validating scan of bookings would prove nothing. New rows are checked.
ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS bookings_combo_items_request_online_only;
ALTER TABLE public.bookings ADD CONSTRAINT bookings_combo_items_request_online_only
  CHECK (combo_items_request IS NULL OR (created_by IS NULL AND jsonb_typeof(combo_items_request) = 'array')) NOT VALID;

-- Runs as the inserting role (anon), like the second request did; the RPC is SECURITY DEFINER and anon already holds EXECUTE on it.
CREATE OR REPLACE FUNCTION public.booking_combo_items_from_request()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.public_create_combo_booking_items(NEW.id, NEW.combo_items_request);
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public.booking_combo_items_from_request() FROM PUBLIC, anon, authenticated;

-- zz: fires after the other AFTER INSERT triggers (trg_sync_booking_therapists writes the primary staff row first; line conflict
-- checks skip the booking's own rows). WHEN keeps it free for every other insert.
DROP TRIGGER IF EXISTS trg_zz_booking_combo_items_from_request ON public.bookings;
CREATE TRIGGER trg_zz_booking_combo_items_from_request
  AFTER INSERT ON public.bookings
  FOR EACH ROW
  WHEN (NEW.combo_items_request IS NOT NULL AND NEW.created_by IS NULL)
  EXECUTE FUNCTION public.booking_combo_items_from_request();

INSERT INTO public.schema_migrations (version, name) VALUES ('481', 'combo-lines-with-booking') ON CONFLICT (version) DO NOTHING;

COMMIT;
