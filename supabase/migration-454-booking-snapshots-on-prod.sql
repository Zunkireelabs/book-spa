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
-- Repair of FINISHED bookings (owner, 4 Dec: "yes, zero guessing"): only where the edit history PROVES the bug, never by comparing to today's names
-- (a different name can be an honest later rename). Proof = a bookings audit row (full old/new row) where therapist_id / service_id / room_id changed
-- but its name copy did not, and the copy is still that stale value today. The right name = what that team member / service / room was called at
-- the time of the edit (its own audit: the old name of the first rename after the edit, else today's name). Only the three name copies change, via
-- migration 449's app.copy_sync hatch (money, status, staff stay blocked). public._repair_booking_copies_482() does it and returns the counts.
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

-- ── finished bookings: repair only what the history proves (see header) ──
CREATE OR REPLACE FUNCTION public._repair_booking_copies_482() RETURNS jsonb
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_t int; v_s int; v_r int;
BEGIN
  PERFORM set_config('app.copy_sync', 'on', true);
  WITH ed AS (   -- per booking: the latest edit that changed the team member
    SELECT DISTINCT ON (a.record_id) a.record_id AS bid, a.changed_at, a.old_data o, a.new_data n
      FROM audit_logs a
     WHERE a.table_name = 'bookings' AND a.action_type = 'UPDATE' AND a.old_data ? 'therapist_id'
       AND (a.old_data->>'therapist_id') IS DISTINCT FROM (a.new_data->>'therapist_id')
     ORDER BY a.record_id, a.changed_at DESC),
  fix AS (
    SELECT bk.id, COALESCE(
             (SELECT x.old_data->>'name' FROM audit_logs x WHERE x.table_name = 'therapists' AND x.record_id = bk.therapist_id
                 AND x.changed_at > ed.changed_at AND x.old_data ? 'name' ORDER BY x.changed_at LIMIT 1),
             (SELECT e.name FROM therapists e WHERE e.id = bk.therapist_id)) AS nm, bk.therapist_name_snapshot AS cur
      FROM ed JOIN bookings bk ON bk.id = ed.bid
     WHERE bk.status NOT IN ('Pending', 'Confirmed', 'In-Progress') AND bk.therapist_id IS NOT NULL
       AND bk.therapist_id::text = ed.n->>'therapist_id'                                                  -- still that therapist
       AND (ed.n->>'therapist_name_snapshot') IS NOT DISTINCT FROM (ed.o->>'therapist_name_snapshot')   -- the edit kept the old name (the bug)
       AND bk.therapist_name_snapshot IS NOT DISTINCT FROM (ed.n->>'therapist_name_snapshot'))         -- and nothing changed it since
  UPDATE bookings b SET therapist_name_snapshot = fix.nm FROM fix WHERE b.id = fix.id AND fix.nm IS NOT NULL AND fix.cur IS DISTINCT FROM fix.nm;
  GET DIAGNOSTICS v_t = ROW_COUNT;

  WITH ed AS (
    SELECT DISTINCT ON (a.record_id) a.record_id AS bid, a.changed_at, a.old_data o, a.new_data n
      FROM audit_logs a
     WHERE a.table_name = 'bookings' AND a.action_type = 'UPDATE' AND a.old_data ? 'service_id'
       AND (a.old_data->>'service_id') IS DISTINCT FROM (a.new_data->>'service_id')
     ORDER BY a.record_id, a.changed_at DESC),
  fix AS (
    SELECT bk.id, COALESCE(
             (SELECT x.old_data->>'name' FROM audit_logs x WHERE x.table_name = 'services' AND x.record_id = bk.service_id
                 AND x.changed_at > ed.changed_at AND (x.old_data->>'name') IS DISTINCT FROM (x.new_data->>'name') ORDER BY x.changed_at LIMIT 1),
             (SELECT e.name FROM services e WHERE e.id = bk.service_id)) AS nm, bk.service_name_snapshot AS cur
      FROM ed JOIN bookings bk ON bk.id = ed.bid
     WHERE bk.status NOT IN ('Pending', 'Confirmed', 'In-Progress')
       AND bk.service_id::text = ed.n->>'service_id'                                                  -- still that service
       AND (ed.n->>'service_name_snapshot') IS NOT DISTINCT FROM (ed.o->>'service_name_snapshot')   -- the edit kept the old name (the bug)
       AND bk.service_name_snapshot IS NOT DISTINCT FROM (ed.n->>'service_name_snapshot'))         -- and nothing changed it since
  UPDATE bookings b SET service_name_snapshot = fix.nm FROM fix WHERE b.id = fix.id AND fix.nm IS NOT NULL AND fix.cur IS DISTINCT FROM fix.nm;
  GET DIAGNOSTICS v_s = ROW_COUNT;

  WITH ed AS (
    SELECT DISTINCT ON (a.record_id) a.record_id AS bid, a.changed_at, a.old_data o, a.new_data n
      FROM audit_logs a
     WHERE a.table_name = 'bookings' AND a.action_type = 'UPDATE' AND a.old_data ? 'room_id'
       AND (a.old_data->>'room_id') IS DISTINCT FROM (a.new_data->>'room_id')
     ORDER BY a.record_id, a.changed_at DESC),
  fix AS (
    SELECT bk.id, COALESCE(
             (SELECT x.old_data->>'name' FROM audit_logs x WHERE x.table_name = 'rooms' AND x.record_id = bk.room_id
                 AND x.changed_at > ed.changed_at AND (x.old_data->>'name') IS DISTINCT FROM (x.new_data->>'name') ORDER BY x.changed_at LIMIT 1),
             (SELECT e.name FROM rooms e WHERE e.id = bk.room_id)) AS nm, bk.room_name_snapshot AS cur
      FROM ed JOIN bookings bk ON bk.id = ed.bid
     WHERE bk.status NOT IN ('Pending', 'Confirmed', 'In-Progress') AND bk.room_id IS NOT NULL
       AND bk.room_id::text = ed.n->>'room_id'                                                  -- still that room
       AND (ed.n->>'room_name_snapshot') IS NOT DISTINCT FROM (ed.o->>'room_name_snapshot')   -- the edit kept the old name (the bug)
       AND bk.room_name_snapshot IS NOT DISTINCT FROM (ed.n->>'room_name_snapshot'))         -- and nothing changed it since
  UPDATE bookings b SET room_name_snapshot = fix.nm FROM fix WHERE b.id = fix.id AND fix.nm IS NOT NULL AND fix.cur IS DISTINCT FROM fix.nm;
  GET DIAGNOSTICS v_r = ROW_COUNT;

  PERFORM set_config('app.copy_sync', 'off', true);
  RETURN jsonb_build_object('staff_names', v_t, 'service_names', v_s, 'room_names', v_r);
END $$;
REVOKE ALL ON FUNCTION public._repair_booking_copies_482() FROM PUBLIC, anon, authenticated;
DO $r$ BEGIN RAISE NOTICE 'migration 454 finished-booking repair: %', public._repair_booking_copies_482(); END $r$;

INSERT INTO public.schema_migrations (version, name) VALUES ('454', 'booking-snapshots-on-prod') ON CONFLICT (version) DO NOTHING;
NOTIFY pgrst, 'reload schema';
COMMIT;
