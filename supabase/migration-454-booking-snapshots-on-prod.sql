-- Migration 454 (ZNLY-482, found by ZNLY-480): a booking's copied names follow a change of service, team member or room on EVERY database (prod never had the trigger).
--
-- A booking stores copies (service name/length/list price/category, team member name, room name) that bills, reports and history read.
-- Migration 002 added populate_booking_snapshots + trg_booking_snapshots, but prod's database never got them (found by ZNLY-480, which builds the
-- CI database from prod's real structure). Everything written since and tested on local relies on it:
--   * visit_set_staff changes therapist_id and KEEPS therapist_name_snapshot  -> on prod the booking shows the OLD team member's name.
--   * visit_update changes service_id (and the price)                         -> on prod the bill reads the OLD service name at the NEW price.
--   * visit_create / "+ Service" (_visit_insert_row) insert with no copies   -> on prod the save fails (NOT NULL service_name_snapshot).
-- The trigger below fixes all three. Unlike 002 it refreshes only what changed (002 re-copied the service on a team-member or room change too):
--   INSERT: fills any copy left empty (a copy given by the caller, e.g. createBooking, is kept).
--   UPDATE: service copies when service_id changes; the team-member name when therapist_id changes; the room name when room_id changes.
-- Closed bookings cannot change service/staff/room anyway (trg_enforce_booking_immutability).
-- Repair: UNFINISHED bookings get their copies set to the current names (migration 449's rule: unfinished bookings follow their source).
-- Finished bookings are left as they are: a different name there can also be an honest later rename (copies are history by design).
-- Reversible: DROP TRIGGER trg_booking_snapshots ON public.bookings (prod's state before); local gets 002's function back from migration 002.

BEGIN;

CREATE OR REPLACE FUNCTION public.populate_booking_snapshots() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_svc record;
BEGIN
  IF NEW.service_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.service_id IS DISTINCT FROM OLD.service_id) THEN
    SELECT s.name, s.duration_minutes, s.price_npr, s.category INTO v_svc FROM public.services s WHERE s.id = NEW.service_id;
    IF FOUND THEN
      IF TG_OP = 'INSERT' THEN
        NEW.service_name_snapshot     := COALESCE(NULLIF(NEW.service_name_snapshot, ''), v_svc.name);
        NEW.service_duration_snapshot := COALESCE(NEW.service_duration_snapshot, v_svc.duration_minutes);
        NEW.service_price_snapshot    := COALESCE(NEW.service_price_snapshot, v_svc.price_npr);
        NEW.service_category_snapshot := COALESCE(NEW.service_category_snapshot, v_svc.category);
      ELSE
        NEW.service_name_snapshot := v_svc.name;  NEW.service_duration_snapshot := v_svc.duration_minutes;
        NEW.service_price_snapshot := v_svc.price_npr;  NEW.service_category_snapshot := v_svc.category;
      END IF;
    END IF;
  END IF;
  IF TG_OP = 'INSERT' AND NULLIF(NEW.therapist_name_snapshot, '') IS NOT NULL THEN
    NULL;  -- given by the caller
  ELSIF TG_OP = 'INSERT' OR NEW.therapist_id IS DISTINCT FROM OLD.therapist_id THEN
    NEW.therapist_name_snapshot := (SELECT t.name FROM public.therapists t WHERE t.id = NEW.therapist_id);
  END IF;
  IF TG_OP = 'INSERT' AND NULLIF(NEW.room_name_snapshot, '') IS NOT NULL THEN
    NULL;
  ELSIF TG_OP = 'INSERT' OR NEW.room_id IS DISTINCT FROM OLD.room_id THEN
    NEW.room_name_snapshot := (SELECT r.name FROM public.rooms r WHERE r.id = NEW.room_id);
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_booking_snapshots ON public.bookings;
CREATE TRIGGER trg_booking_snapshots BEFORE INSERT OR UPDATE OF service_id, therapist_id, room_id ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.populate_booking_snapshots();

-- repair: unfinished bookings show their current service / team member / room (only the name copies; prices and lengths are not touched)
SELECT set_config('app.copy_sync', 'on', true);   -- a copy refresh, not a person's edit: no audit row per booking (migration 449's switch)
UPDATE public.bookings b SET service_name_snapshot = s.name
  FROM public.services s WHERE s.id = b.service_id AND b.status IN ('Pending', 'Confirmed', 'In-Progress') AND b.service_name_snapshot IS DISTINCT FROM s.name;
UPDATE public.bookings b SET therapist_name_snapshot = t.name
  FROM public.therapists t WHERE t.id = b.therapist_id AND b.status IN ('Pending', 'Confirmed', 'In-Progress') AND b.therapist_name_snapshot IS DISTINCT FROM t.name;
UPDATE public.bookings b SET room_name_snapshot = r.name
  FROM public.rooms r WHERE r.id = b.room_id AND b.status IN ('Pending', 'Confirmed', 'In-Progress') AND b.room_name_snapshot IS DISTINCT FROM r.name;

SELECT set_config('app.copy_sync', 'off', true);

INSERT INTO public.schema_migrations (version, name) VALUES ('454', 'booking-snapshots-on-prod') ON CONFLICT (version) DO NOTHING;
NOTIFY pgrst, 'reload schema';
COMMIT;
