-- Editing a booking that has a staff member AND a room failed with "ROOM_AT_CAPACITY: Room is fully booked" even though the room picker said Free.
-- Cause: _visit_sync_junction (430) re-inserted the junction row with room_id = the booking's OWN room, and check_booking_therapist_room_capacity (171)
-- counted bookings in that room without excluding the booking itself, so a 1-bed room was "full" by the booking alone. The same copy also made
-- check_room_capacity count the booking twice (bookings.room_id + booking_therapists.room_id) for everyone else.
-- Rule: booking_therapists.room_id holds a room ONLY when it differs from the booking's room (a real per-staff override, e.g. a couple booking); otherwise NULL.

-- 1. The check never counts the booking being saved. Body is the live migration-171 one; the only change is `AND b.id <> NEW.booking_id`.
CREATE OR REPLACE FUNCTION check_booking_therapist_room_capacity()
RETURNS TRIGGER AS $$
DECLARE
  v_capacity integer;
  v_occupied integer;
  v_date date;
  v_start_time time;
  v_end_time time;
  v_start_dt timestamptz;
  v_end_dt timestamptz;
  v_booking_status text;
BEGIN
  IF NEW.room_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT b.date, b.status,
         COALESCE(NEW.start_time, b.start_time),
         COALESCE(NEW.end_time, b.end_time)
    INTO v_date, v_booking_status, v_start_time, v_end_time
  FROM bookings b
  WHERE b.id = NEW.booking_id;

  IF v_booking_status IN ('Cancelled', 'No Show') THEN
    RETURN NEW;
  END IF;

  v_start_dt := (v_date + v_start_time) AT TIME ZONE 'Asia/Kathmandu';
  v_end_dt := (v_date + v_end_time) AT TIME ZONE 'Asia/Kathmandu';

  -- Same advisory-lock pattern as check_room_capacity(): serialize concurrent writers targeting
  -- this room/date for the rest of this transaction.
  PERFORM pg_advisory_xact_lock(hashtext(NEW.room_id::text || v_date::text));

  SELECT capacity INTO v_capacity FROM rooms WHERE id = NEW.room_id;

  SELECT
    (SELECT count(*)
       FROM bookings b
       WHERE b.room_id = NEW.room_id
         AND b.id <> NEW.booking_id
         AND b.status NOT IN ('Cancelled', 'No Show')
         AND tstzrange(b.start_datetime, b.end_datetime) && tstzrange(v_start_dt, v_end_dt))
    +
    (SELECT count(*)
       FROM booking_therapists bt
       JOIN bookings b2 ON b2.id = bt.booking_id
       WHERE bt.room_id = NEW.room_id
         AND b2.status NOT IN ('Cancelled', 'No Show')
         AND bt.booking_id != NEW.booking_id
         AND (TG_OP = 'INSERT' OR bt.id != NEW.id)
         AND tstzrange(
               (b2.date + COALESCE(bt.start_time, b2.start_time)) AT TIME ZONE 'Asia/Kathmandu',
               (b2.date + COALESCE(bt.end_time, b2.end_time)) AT TIME ZONE 'Asia/Kathmandu'
             ) && tstzrange(v_start_dt, v_end_dt))
  INTO v_occupied;

  IF v_occupied >= COALESCE(v_capacity, 1) THEN
    RAISE EXCEPTION 'ROOM_AT_CAPACITY: Room is fully booked for this time range.'
      USING ERRCODE = 'P0003';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql
SET search_path = public;

-- 2. The sync keeps a previous junction room only when it is a real override (differs from the booking's room); otherwise room_id stays NULL.
CREATE OR REPLACE FUNCTION public._visit_sync_junction(p_booking_id uuid)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE v_override uuid;
BEGIN
  SELECT bt.room_id INTO v_override
    FROM public.booking_therapists bt JOIN public.bookings b ON b.id = bt.booking_id
   WHERE bt.booking_id = p_booking_id AND bt.room_id IS NOT NULL AND bt.room_id IS DISTINCT FROM b.room_id
   LIMIT 1;
  DELETE FROM public.booking_therapists WHERE booking_id = p_booking_id;
  INSERT INTO public.booking_therapists (booking_id, therapist_id, start_time, end_time, room_id)
  SELECT b.id, b.therapist_id, b.start_time, b.end_time, v_override FROM public.bookings b WHERE b.id = p_booking_id AND b.therapist_id IS NOT NULL;
END $$;

-- 3. Clean existing rows: a junction room equal to the booking's own room is not an override. NULL returns early from the capacity trigger; the
-- other booking_therapists triggers only fire on other columns or return early when times/staff are unchanged.
UPDATE public.booking_therapists bt SET room_id = NULL
  FROM public.bookings b
 WHERE b.id = bt.booking_id AND bt.room_id = b.room_id;

INSERT INTO public.schema_migrations (version, name)
VALUES ('447', 'room-capacity-self-count') ON CONFLICT (version) DO NOTHING;
