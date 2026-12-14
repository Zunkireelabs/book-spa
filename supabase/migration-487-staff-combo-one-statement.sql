-- Migration 487 (ZNLY-590): a STAFF combo booking and its lines save in ONE statement, so a refused line never leaves a bare combo booking.
--   Before: createBooking wrote the booking at the combo's own price, then createComboBookingItems inserted the lines (service_price_for_therapist
--   per line) and updated base_amount, as separate requests. A refused line (ROOM_AT_CAPACITY, THERAPIST_CONFLICT, availability...) left the booking
--   as one block with no lines; the screen only said "Booking created, but combo components failed".
--   Now: the staff INSERT carries the lines in bookings.combo_items_request (what comboLineItems builds: the one source of offsets) and the same
--   AFTER INSERT trigger as 481 writes them, so any refusal rolls back booking + lines + booking_therapists + notification together.
--   One source for the rules: the set checks (COMBO_STAFF_CLASH, COMBO_ROOM_FULL), the price per line, the room-lock order (484) and the eligibility
--   rename move out of public_create_combo_booking_items into _combo_write_lines, which BOTH the online RPC and the staff trigger call.
--   Online is unchanged: same checks in the same order (guards, show_online, then the shared set), same rows, same base_amount. One difference:
--   a line whose price is NULL is refused with COMBO_PRICE_MISSING on both paths (online used to hit the NOT NULL column; the old staff client
--   silently wrote 0).
--   Staff rules: created_by must be the signed-in user (the client sets created_by itself; without this a client could claim the online branch or
--   another user), at least one line, lines carry the booking's availability_override_reason (the line guard is the one authority), and it is
--   cleared on the lines again afterwards (what clearAvailabilityOverride did). Runs as the inserting role: RLS on booking_combo_items (288) keeps a
--   staff of org X from writing lines for org Y. No SECURITY DEFINER added. _combo_write_lines is granted to authenticated for that reason, and refuses
--   a signed-in caller unless it runs inside the insert trigger on a booking of theirs that has no lines yet (a direct /rpc call is refused).
--   The CHECK 481 added (online only) is replaced by a plain "is an array" check.
-- Idempotent: CREATE OR REPLACE / DROP IF EXISTS. Rollback (manual): restore the 484 body of public_create_combo_booking_items and the 481 body of
--   booking_combo_items_from_request and its trigger WHEN (NEW.created_by IS NULL), re-add bookings_combo_items_request_online_only (481), then
--   DROP FUNCTION public._combo_write_lines(uuid, jsonb, text).

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS bookings_combo_items_request_online_only;
ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS bookings_combo_items_request_is_array;
ALTER TABLE public.bookings ADD CONSTRAINT bookings_combo_items_request_is_array
  CHECK (combo_items_request IS NULL OR jsonb_typeof(combo_items_request) = 'array') NOT VALID;

-- The shared writer. p_override: the staff availability-override reason (NULL online).
CREATE OR REPLACE FUNCTION public._combo_write_lines(p_booking_id uuid, p_items jsonb, p_override text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  -- Callable only from the insert trigger when the caller is a signed-in role. The grant to authenticated exists so the trigger (which runs as
  -- the inserting staff) can reach this, but PostgREST would expose it as /rpc too: a direct call has pg_trigger_depth() = 0 and is refused, so
  -- it can never write lines onto, or reprice, an existing booking. (Chosen over "xmin = current transaction": a row inserted inside a
  -- subtransaction, e.g. a plpgsql EXCEPTION block, carries the subtransaction's xid, so an xmin test is fragile; trigger depth is not.)
  -- The online RPC is SECURITY DEFINER, so its current_user is the owner and it keeps its own guards (created_by NULL, no lines, not paid).
  IF current_user IN ('authenticated', 'anon') THEN
    IF pg_trigger_depth() = 0
       OR EXISTS (SELECT 1 FROM public.booking_combo_items WHERE booking_id = p_booking_id)
       OR NOT EXISTS (SELECT 1 FROM public.bookings WHERE id = p_booking_id AND created_by IS NOT DISTINCT FROM auth.uid()) THEN
      RAISE EXCEPTION 'COMBO_NOT_ALLOWED: Combo steps can only be written while the booking is being created.';
    END IF;
  END IF;

  -- A step without a price is refused, never saved at 0 (service_price_for_therapist is NULL only for an unknown service).
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_items) AS item
             WHERE public.service_price_for_therapist((item->>'service_id')::uuid, NULLIF(item->>'therapist_id', '')::uuid) IS NULL) THEN
    RAISE EXCEPTION 'COMBO_PRICE_MISSING: A step in this combo has no price set. Set the service price first.';
  END IF;

  -- ZNLY-582: a combo's lines are checked as a set before any is written. For an online booking every line's staff is the one copied from the booking. The same rule as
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
      display_order, date, start_time, commission_weight, base_share_amount, availability_override_reason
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
      ),
      p_override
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

  IF p_override IS NOT NULL THEN
    UPDATE public.booking_combo_items SET availability_override_reason = NULL
     WHERE booking_id = p_booking_id AND availability_override_reason IS NOT NULL;
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public._combo_write_lines(uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._combo_write_lines(uuid, jsonb, text) TO authenticated;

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

  PERFORM public._combo_write_lines(p_booking_id, p_items, NULL);

  RETURN QUERY
  SELECT * FROM public.booking_combo_items WHERE booking_id = p_booking_id ORDER BY display_order;
END;
$function$;

-- 481's trigger function, now for both branches. Runs as the inserting role.
CREATE OR REPLACE FUNCTION public.booking_combo_items_from_request()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.created_by IS NULL THEN
    PERFORM public.public_create_combo_booking_items(NEW.id, NEW.combo_items_request);   -- online, as 481
  ELSE
    IF NEW.created_by IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'COMBO_NOT_ALLOWED: This booking can only be saved by the signed-in user.';
    END IF;
    IF jsonb_array_length(NEW.combo_items_request) = 0 THEN
      RAISE EXCEPTION 'COMBO_LINES_MISSING: A combo booking needs at least one step.';
    END IF;
    PERFORM public._combo_write_lines(NEW.id, NEW.combo_items_request, NEW.availability_override_reason);
  END IF;
  RETURN NULL;
END;
$function$;
REVOKE ALL ON FUNCTION public.booking_combo_items_from_request() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_zz_booking_combo_items_from_request ON public.bookings;
CREATE TRIGGER trg_zz_booking_combo_items_from_request
  AFTER INSERT ON public.bookings
  FOR EACH ROW
  WHEN (NEW.combo_items_request IS NOT NULL)
  EXECUTE FUNCTION public.booking_combo_items_from_request();

INSERT INTO public.schema_migrations (version, name) VALUES ('487', 'staff-combo-one-statement') ON CONFLICT (version) DO NOTHING;

COMMIT;
