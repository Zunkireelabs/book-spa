-- ZNLY-583 golden check only: the room counts exactly as the triggers did them before migration 484, as pg_temp functions.
-- Never applied to a database.
--   znly583_old_booking: check_room_capacity (migration 434, prod), for a booking p_booking (UPDATE form: b.id != NEW.id; on INSERT the row
--   isn't in the table yet, so the two forms give the same count).
--   znly583_old_bt: check_booking_therapist_room_capacity (migration 447), for a booking_therapists row of booking p_booking.
CREATE OR REPLACE FUNCTION pg_temp.znly583_old_booking(p_room uuid, p_start timestamptz, p_end timestamptz, p_booking uuid)
RETURNS integer LANGUAGE sql STABLE AS $f$
  SELECT ((SELECT count(*)
       FROM public.bookings b
       WHERE b.room_id = p_room
         AND b.status NOT IN ('Cancelled', 'No Show')
         AND b.id IS DISTINCT FROM p_booking
         AND tstzrange(b.start_datetime, b.end_datetime) && tstzrange(p_start, p_end))
    +
    (SELECT count(*)
       FROM public.booking_therapists bt
       JOIN public.bookings b2 ON b2.id = bt.booking_id
       WHERE bt.room_id = p_room
         AND b2.status NOT IN ('Cancelled', 'No Show')
         AND bt.booking_id IS DISTINCT FROM p_booking
         AND tstzrange(
               (b2.date + COALESCE(bt.start_time, b2.start_time)) AT TIME ZONE 'Asia/Kathmandu',
               (b2.date + COALESCE(bt.end_time, b2.end_time)) AT TIME ZONE 'Asia/Kathmandu'
             ) && tstzrange(p_start, p_end)))::integer
$f$;

CREATE OR REPLACE FUNCTION pg_temp.znly583_old_bt(p_room uuid, p_start timestamptz, p_end timestamptz, p_booking uuid)
RETURNS integer LANGUAGE sql STABLE AS $f$
  SELECT ((SELECT count(*)
       FROM public.bookings b
       WHERE b.room_id = p_room
         AND b.id <> p_booking
         AND b.status NOT IN ('Cancelled', 'No Show')
         AND tstzrange(b.start_datetime, b.end_datetime) && tstzrange(p_start, p_end))
    +
    (SELECT count(*)
       FROM public.booking_therapists bt
       JOIN public.bookings b2 ON b2.id = bt.booking_id
       WHERE bt.room_id = p_room
         AND b2.status NOT IN ('Cancelled', 'No Show')
         AND bt.booking_id != p_booking
         AND tstzrange(
               (b2.date + COALESCE(bt.start_time, b2.start_time)) AT TIME ZONE 'Asia/Kathmandu',
               (b2.date + COALESCE(bt.end_time, b2.end_time)) AT TIME ZONE 'Asia/Kathmandu'
             ) && tstzrange(p_start, p_end)))::integer
$f$;
