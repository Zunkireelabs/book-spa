-- Migration 484 (ZNLY-583): a room holds up to its capacity, combo steps included, by one counting rule.
--   Before: concurrent combo steps sharing a room were refused whatever the room's capacity:
--   1. excl_combo_item_room_overlap (288/414) refused ANY two overlapping lines in one room.
--   2. check_booking_combo_item_room_capacity (288) counted the line's OWN parent booking (same self-count 447 fixed for booking_therapists),
--      so a 1-bed room refused even one line and a 2-bed room refused the second.
--   3. check_room_capacity / check_booking_therapist_room_capacity never counted combo lines, so a separate booking could overfill a room a
--      combo's steps were using.
--   Now: public._room_places_used is the one rule all three triggers call. A booking with combo lines in a room counts through those lines
--   (each line one place, in its own window), not through its own row; any other booking counts by its row; booking_therapists room
--   overrides count as before. Each caller skips itself: a booking never counts its own row, overrides or lines; a line never counts its own
--   parent's row or overrides, but does count its sibling lines (that is the point: a couples room takes two concurrent steps, not three).
--   For a booking or override with no combo lines in that room the count is exactly the old one (golden in supabase/tests/znly-583.sql).
--   The exclusion constraint goes; the capacity trigger is the rule. Its gist index goes with it, so a btree on (room_id, start_datetime)
--   keeps the line lookup indexed.
--   public_create_combo_booking_items (body = 482): a set-based pre-check refuses COMBO_ROOM_FULL when the booking's own lines alone need
--   more places in a room than it has. Over capacity because of other bookings stays ROOM_AT_CAPACITY. Both atomic (one INSERT, 481).
--   Locks: unchanged. Every trigger still takes pg_advisory_xact_lock(hashtext(room_id || date)) before counting, so writers to bookings,
--   booking_therapists and combo lines of one room and day stay serialized. A line's date is always its booking's date and a line can't
--   cross midnight (compute_combo_item_datetimes refuses), so a combo takes keys of one date only. The staff writer inserts its lines
--   sorted by room (createComboBookingItems) and the RPC inserts them ORDER BY room_id, so two combo writers take room keys in the same order.
--   Grants: CREATE OR REPLACE keeps every existing grant. _room_places_used is SECURITY INVOKER like the trigger bodies it came from, so it
--   counts exactly the rows the old inline counts saw for the same caller; it keeps the default EXECUTE the triggers' callers need.
-- Idempotent: CREATE OR REPLACE / IF EXISTS / IF NOT EXISTS.
-- Rollback (manual, in one transaction):
--   1. Re-run check_room_capacity() from migration-434-extend-booking-length.sql, check_booking_therapist_room_capacity() from
--      migration-447-room-capacity-self-count.sql, check_booking_combo_item_room_capacity() from migration-288-services-combo.sql
--      (the prod bodies, also in supabase/baseline/prod-baseline.sql), and public_create_combo_booking_items from migration-482.
--   2. ALTER TABLE public.booking_combo_items ADD CONSTRAINT excl_combo_item_room_overlap
--        EXCLUDE USING gist (room_id WITH =, tstzrange(start_datetime, end_datetime) WITH &&)
--        WHERE (room_id IS NOT NULL AND start_datetime IS NOT NULL);   -- fails if two lines now share a room at one time: move one first
--   3. DROP INDEX IF EXISTS public.idx_booking_combo_items_room_start; DROP FUNCTION IF EXISTS public._room_places_used(uuid, timestamptz, timestamptz, uuid, uuid);
--   4. DELETE FROM public.schema_migrations WHERE version = '484';

BEGIN;
SET LOCAL lock_timeout = '5s';

-- The one counting rule. p_booking = the booking being saved (or the parent of the line being saved); p_line = the line being saved, NULL
-- when the caller is a booking or a booking_therapists row.
CREATE OR REPLACE FUNCTION public._room_places_used(p_room uuid, p_start timestamptz, p_end timestamptz, p_booking uuid, p_line uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
STABLE
AS $function$
BEGIN
  -- plpgsql, not sql: its plan is cached per session; a non-inlined sql function is planned again on every trigger call.
  -- No SET search_path (tables are schema-qualified instead): it runs on every booking write, so no per-call settings save/restore.
  -- Timed against the old inline counts: no difference beyond noise (ZNLY-583 report).
  RETURN (
    (SELECT count(*)
       FROM public.bookings b
      WHERE b.room_id = p_room
        AND b.status NOT IN ('Cancelled', 'No Show')
        AND b.id IS DISTINCT FROM p_booking
        AND tstzrange(b.start_datetime, b.end_datetime) && tstzrange(p_start, p_end)
        AND NOT EXISTS (SELECT 1 FROM public.booking_combo_items x
                         WHERE x.booking_id = b.id AND x.room_id = p_room AND x.start_datetime IS NOT NULL))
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
            ) && tstzrange(p_start, p_end))
    +
    (SELECT count(*)
       FROM public.booking_combo_items c
       JOIN public.bookings b3 ON b3.id = c.booking_id
      WHERE c.room_id = p_room
        AND b3.status NOT IN ('Cancelled', 'No Show')
        AND c.start_datetime IS NOT NULL
        AND c.start_datetime < p_end
        AND tstzrange(c.start_datetime, c.end_datetime) && tstzrange(p_start, p_end)
        AND CASE WHEN p_line IS NULL THEN c.booking_id IS DISTINCT FROM p_booking ELSE c.id IS DISTINCT FROM p_line END)
  )::integer;
END
$function$;

-- bookings: body = 434 (prod); only the count changes.
CREATE OR REPLACE FUNCTION public.check_room_capacity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_capacity integer;
BEGIN
  IF NEW.room_id IS NULL OR NEW.status IN ('Cancelled', 'No Show') THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(NEW.room_id::text || NEW.date::text));

  SELECT capacity INTO v_capacity FROM rooms WHERE id = NEW.room_id;

  IF public._room_places_used(NEW.room_id, NEW.start_datetime, NEW.end_datetime, NEW.id) >= COALESCE(v_capacity, 1) THEN
    RAISE EXCEPTION 'ROOM_AT_CAPACITY: Room is fully booked for this time range.'
      USING ERRCODE = 'P0003';
  END IF;

  RETURN NEW;
END;
$function$;

-- booking_therapists: body = 447; only the count changes.
CREATE OR REPLACE FUNCTION public.check_booking_therapist_room_capacity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_capacity integer;
  v_date date;
  v_start_time time;
  v_end_time time;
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

  PERFORM pg_advisory_xact_lock(hashtext(NEW.room_id::text || v_date::text));

  SELECT capacity INTO v_capacity FROM rooms WHERE id = NEW.room_id;

  IF public._room_places_used(NEW.room_id,
                              (v_date + v_start_time) AT TIME ZONE 'Asia/Kathmandu',
                              (v_date + v_end_time) AT TIME ZONE 'Asia/Kathmandu',
                              NEW.booking_id) >= COALESCE(v_capacity, 1) THEN
    RAISE EXCEPTION 'ROOM_AT_CAPACITY: Room is fully booked for this time range.'
      USING ERRCODE = 'P0003';
  END IF;

  RETURN NEW;
END;
$function$;

-- booking_combo_items: body = 288; the count now skips the line's own parent and counts its sibling lines.
CREATE OR REPLACE FUNCTION public.check_booking_combo_item_room_capacity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_capacity integer;
  v_booking_status text;
BEGIN
  IF NEW.room_id IS NULL OR NEW.start_datetime IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT status INTO v_booking_status FROM bookings WHERE id = NEW.booking_id;
  IF v_booking_status IN ('Cancelled', 'No Show') THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(NEW.room_id::text || NEW.date::text));

  SELECT capacity INTO v_capacity FROM rooms WHERE id = NEW.room_id;

  IF public._room_places_used(NEW.room_id, NEW.start_datetime, NEW.end_datetime, NEW.booking_id, NEW.id) >= COALESCE(v_capacity, 1) THEN
    RAISE EXCEPTION 'ROOM_AT_CAPACITY: Room is fully booked for this time range.'
      USING ERRCODE = 'P0003';
  END IF;

  RETURN NEW;
END;
$function$;

ALTER TABLE public.booking_combo_items DROP CONSTRAINT IF EXISTS excl_combo_item_room_overlap;
CREATE INDEX IF NOT EXISTS idx_booking_combo_items_room_start
  ON public.booking_combo_items (room_id, start_datetime) WHERE room_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.public_create_combo_booking_items(p_booking_id uuid, p_items jsonb)
RETURNS SETOF booking_combo_items
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = p_booking_id) THEN
    RAISE EXCEPTION 'public_create_combo_booking_items: booking % not found', p_booking_id;
  END IF;
  IF EXISTS (SELECT 1 FROM public.bookings WHERE id = p_booking_id AND created_by IS NOT NULL) THEN
    RAISE EXCEPTION 'public_create_combo_booking_items: booking % was not created anonymously', p_booking_id;
  END IF;

  -- No replay guard existed: calling this twice for the same booking appended
  -- duplicate lines (booking_combo_items has no unique constraint) and
  -- recomputed base_amount upward each time. Refuse once lines already exist
  -- for this booking, and refuse once it's paid — a paid booking's amount is
  -- settled and must not move under it.
  IF EXISTS (SELECT 1 FROM public.booking_combo_items WHERE booking_id = p_booking_id) THEN
    RAISE EXCEPTION 'public_create_combo_booking_items: booking % already has combo items', p_booking_id;
  END IF;
  IF EXISTS (SELECT 1 FROM public.bookings WHERE id = p_booking_id AND payment_status = 'paid') THEN
    RAISE EXCEPTION 'public_create_combo_booking_items: booking % is already paid', p_booking_id;
  END IF;

  -- ZNLY-547: refuse a staff member hidden from online booking (same condition as public_get_bookable_therapists,
  -- t.show_online = true, migration 472). One set-based check over all items, before any line is written.
  -- An item without a therapist_id ("any staff") is not checked.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) AS item
             JOIN public.therapists t ON t.id = NULLIF(item->>'therapist_id', '')::uuid
             WHERE NOT t.show_online) THEN
    RAISE EXCEPTION 'THERAPIST_NOT_ONLINE: One or more selected staff are not available for online booking.';
  END IF;

  -- ZNLY-582: online customers never pick staff per step, so every line's staff is the one copied from the booking. The same rule as
  -- comboInheritProblems (src/utils/comboLines.js): a copied staff can't take a line overlapping an earlier line of this booking they
  -- are already on (unless the booking allows overlap), and can't take a line whose service they don't do. Refused with a clear code;
  -- the booking is written in the same statement (migration 481), so nothing is half-written. Set-based, before any line is written.
  IF NOT COALESCE((SELECT b.allows_overlap FROM public.bookings b WHERE b.id = p_booking_id), false) AND EXISTS (
    WITH it AS (
      SELECT (item->>'display_order')::int AS ord, NULLIF(item->>'therapist_id', '')::uuid AS tid,
             (item->>'date')::date + (item->>'start_time')::time AS s,
             (item->>'date')::date + (item->>'start_time')::time + s.duration_minutes * interval '1 minute' AS e
      FROM jsonb_array_elements(p_items) AS item
      JOIN public.services s ON s.id = (item->>'service_id')::uuid
    )
    SELECT 1 FROM it a JOIN it b ON b.tid = a.tid AND b.ord < a.ord AND b.s < a.e AND a.s < b.e
  ) THEN
    RAISE EXCEPTION 'COMBO_STAFF_CLASH: Two steps of this combo run at the same time, so they need two staff members.';
  END IF;

  -- ZNLY-583: the booking's own lines alone need more places in one room than it has (most lines running at one instant > capacity).
  -- Same counting as _room_places_used for sibling lines. Other bookings in the room are the line trigger's job (ROOM_AT_CAPACITY).
  IF EXISTS (
    WITH it AS (
      SELECT x.n, NULLIF(x.item->>'room_id', '')::uuid AS rid,
             (x.item->>'date')::date + (x.item->>'start_time')::time AS s,
             (x.item->>'date')::date + (x.item->>'start_time')::time + s.duration_minutes * interval '1 minute' AS e
      FROM jsonb_array_elements(p_items) WITH ORDINALITY AS x(item, n)
      JOIN public.services s ON s.id = (x.item->>'service_id')::uuid
    )
    -- per line a: how many lines (a included) are running in its room at the instant a starts
    SELECT 1 FROM it a JOIN it b ON b.rid = a.rid AND b.s <= a.s AND a.s < b.e
    JOIN public.rooms r ON r.id = a.rid
    GROUP BY a.n, r.capacity
    HAVING count(*) > COALESCE(r.capacity, 1)
  ) THEN
    RAISE EXCEPTION 'COMBO_ROOM_FULL: Steps of this combo running at the same time need more places than the room has.';
  END IF;

  -- Eligibility is judged by the line's own guard (check_therapist_booking_guards, via trg_0_d_combo_item_availability_check), the one
  -- authority for it: its refusal is renamed for a combo line. Any other refusal passes through unchanged.
  -- ORDER BY room: every combo writer takes the room locks in the same order (see header).
  BEGIN
    INSERT INTO public.booking_combo_items (
      booking_id, component_id, service_id, therapist_id, room_id,
      display_order, date, start_time, commission_weight, base_share_amount
    )
    SELECT
      p_booking_id,
      NULLIF(item->>'component_id', '')::uuid,
      (item->>'service_id')::uuid,
      NULLIF(item->>'therapist_id', '')::uuid,
      NULLIF(item->>'room_id', '')::uuid,
      (item->>'display_order')::int,
      (item->>'date')::date,
      (item->>'start_time')::time,
      1,
      public.service_price_for_therapist(
        (item->>'service_id')::uuid,
        NULLIF(item->>'therapist_id', '')::uuid
      )
    FROM jsonb_array_elements(p_items) AS item
    ORDER BY NULLIF(item->>'room_id', '')::uuid NULLS LAST;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'THERAPIST_NOT_ELIGIBLE:%' THEN
      RAISE EXCEPTION 'COMBO_STAFF_NOT_ELIGIBLE: %', split_part(SQLERRM, 'THERAPIST_NOT_ELIGIBLE: ', 2);
    END IF;
    RAISE;
  END;

  UPDATE public.bookings
  SET base_amount = (
    SELECT COALESCE(SUM(base_share_amount), 0)
    FROM public.booking_combo_items
    WHERE booking_id = p_booking_id
  )
  WHERE id = p_booking_id;

  RETURN QUERY
  SELECT * FROM public.booking_combo_items WHERE booking_id = p_booking_id ORDER BY display_order;
END;
$function$;

INSERT INTO public.schema_migrations (version, name) VALUES ('484', 'combo-room-capacity') ON CONFLICT (version) DO NOTHING;

COMMIT;
