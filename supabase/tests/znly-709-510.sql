-- ZNLY-709 (migration 510): rescheduling a combo booking carries every combo line (person, room, offset, length, share, weight) to the new booking.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ709 test fixture', true);

INSERT INTO organizations (id, name, code, slug, settings) VALUES ('70900000-0000-0000-0000-00000000000a', 'ZZ709 A', 'ZZ709A', 'zz709-a', '{}'::jsonb);
INSERT INTO branches (id, name, org_id, is_active) VALUES ('70900000-0000-0000-0000-0000000000a1', 'ZZ709 A1', '70900000-0000-0000-0000-00000000000a', true);
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES
  ('70900000-0000-0000-0000-0000000e0001', '70900000-0000-0000-0000-0000000000a1', 'ZZ709 Room 1', 1, true),
  ('70900000-0000-0000-0000-0000000e0002', '70900000-0000-0000-0000-0000000000a1', 'ZZ709 Room 2', 1, true),
  ('70900000-0000-0000-0000-0000000e0003', '70900000-0000-0000-0000-0000000000a1', 'ZZ709 Room 3', 1, true);
INSERT INTO price_tiers (id, org_id, name) VALUES ('70900000-0000-0000-0000-0000000a0001', '70900000-0000-0000-0000-00000000000a', 'Senior');
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type) VALUES
  ('70900000-0000-0000-0000-0000000f0001', 'ZZ709 Combo', 180, 2800, '70900000-0000-0000-0000-00000000000a', 'fixed'),
  ('70900000-0000-0000-0000-0000000f0002', 'ZZ709 Massage', 60, 1000, '70900000-0000-0000-0000-00000000000a', 'tiered'),
  ('70900000-0000-0000-0000-0000000f0003', 'ZZ709 Facial', 60, 800, '70900000-0000-0000-0000-00000000000a', 'fixed');
INSERT INTO service_tier_prices (service_id, price_tier_id, price_npr) VALUES ('70900000-0000-0000-0000-0000000f0002', '70900000-0000-0000-0000-0000000a0001', 1500);
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, price_tier_id) VALUES
  ('70900000-0000-0000-0000-000000000001', '70900000-0000-0000-0000-0000000000a1', 'Asha',   'Female', '70900000-0000-0000-0000-00000000000a', true, NULL),
  ('70900000-0000-0000-0000-000000000002', '70900000-0000-0000-0000-0000000000a1', 'Bina',   'Female', '70900000-0000-0000-0000-00000000000a', true, NULL),
  ('70900000-0000-0000-0000-000000000003', '70900000-0000-0000-0000-0000000000a1', 'Chitra', 'Female', '70900000-0000-0000-0000-00000000000a', true, '70900000-0000-0000-0000-0000000a0001');
INSERT INTO auth.users (id, email) VALUES ('70900000-0000-0000-0000-000000000102', 'zz709-2@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility) VALUES
  ('70900000-0000-0000-0000-000000000102', 'zz709-2@example.test', 'ZZ Manager', 'manager', '70900000-0000-0000-0000-0000000000a1', '70900000-0000-0000-0000-00000000000a', 'email', 'all');

-- booking n: day = Nepal today + 20 + n, A (therapist `ther`) 17:00-19:00, room 1, Confirmed
CREATE FUNCTION pg_temp.day(n int) RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date + 20 + n $$;
CREATE FUNCTION pg_temp.b(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('70900000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.t(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('70900000-0000-0000-0000-00000000000' || n)::uuid $$;
CREATE FUNCTION pg_temp.r(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('70900000-0000-0000-0000-0000000e000' || n)::uuid $$;
CREATE FUNCTION pg_temp.mk(n int, ther int, t time DEFAULT '17:00', dayn int DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_d date := pg_temp.day(COALESCE(dayn, n));
BEGIN
  INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, end_time,
                        start_datetime, end_datetime, base_amount, discount_amount, final_amount, created_by, status, payment_status)
  VALUES (pg_temp.b(n), '70900000-0000-0000-0000-0000000000a1', pg_temp.r(1), '70900000-0000-0000-0000-0000000f0001', pg_temp.t(ther),
          'ZZ709 guest ' || n, '9800000706', v_d, t, t + interval '3 hours',
          (v_d + t) AT TIME ZONE 'Asia/Kathmandu', (v_d + t + interval '3 hours') AT TIME ZONE 'Asia/Kathmandu', 2800, 0, 2800,
          '70900000-0000-0000-0000-000000000102', 'Confirmed', 'unpaid');
END $$;
-- a person's own slice on a booking: start-end and room
CREATE FUNCTION pg_temp.sl(bk uuid, t int) RETURNS text LANGUAGE sql AS $$
  SELECT start_time || '-' || end_time || ' r=' || COALESCE(right(room_id::text, 1), '-') FROM booking_therapists WHERE booking_id = bk AND therapist_id = pg_temp.t(t) $$;
CREATE FUNCTION pg_temp.snap(bk uuid) RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE((SELECT date::text || ' ' || start_time || '-' || end_time || ' ' || status::text || ' main=' || COALESCE(therapist_id::text, '-') || ' room=' || room_id FROM bookings WHERE id = bk), '') || ' | ' ||
         COALESCE((SELECT string_agg(right(therapist_id::text, 1) || '@' || start_time || '-' || end_time || '/' || COALESCE(right(room_id::text, 1), '-'), ',' ORDER BY therapist_id) FROM booking_therapists WHERE booking_id = bk), '-') $$;
-- Call reschedule_booking as the signed-in manager. Returns the new booking id.
CREATE FUNCTION pg_temp.rs(bk int, nd date, ns time, ther int, room int DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '70900000-0000-0000-0000-000000000102', 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r := public.reschedule_booking(pg_temp.b(bk), nd, ns, CASE WHEN ther IS NULL THEN NULL ELSE pg_temp.t(ther) END, CASE WHEN room IS NULL THEN NULL ELSE pg_temp.r(room) END, 'zz709 test');
  RESET ROLE;
  RETURN (r ->> 'id')::uuid;
END $$;
-- Expect a refusal whose message starts with `code` (or whose SQLSTATE is `code`); the original booking and its people must be unchanged.
CREATE FUNCTION pg_temp.no(label text, code text, bk int, nd date, ns time, ther int, room int DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE before text := pg_temp.snap(pg_temp.b(bk)); n_before int := (SELECT count(*) FROM bookings);
BEGIN
  BEGIN
    PERFORM pg_temp.rs(bk, nd, ns, ther, room);
    RAISE EXCEPTION 'FAIL %: expected %, it was saved', label, code;
  EXCEPTION WHEN others THEN
    RESET ROLE;
    IF SQLERRM LIKE 'FAIL %' THEN RAISE; END IF;
    IF SQLERRM NOT LIKE code || '%' AND SQLSTATE <> code THEN RAISE EXCEPTION 'FAIL %: expected %, got % (%)', label, code, SQLERRM, SQLSTATE; END IF;
  END;
  IF pg_temp.snap(pg_temp.b(bk)) <> before THEN RAISE EXCEPTION 'FAIL %: a refusal changed the booking: % -> %', label, before, pg_temp.snap(pg_temp.b(bk)); END IF;
  IF (SELECT count(*) FROM bookings) <> n_before THEN RAISE EXCEPTION 'FAIL %: a refusal left a new booking behind', label; END IF;
END $$;


-- a combo line, as the system would write it: the line trigger fills end_time / datetimes
CREATE FUNCTION pg_temp.ln(bk int, ord int, svc int, ther int, rm int, t time, share numeric, w numeric) RETURNS void LANGUAGE sql AS $$
  INSERT INTO booking_combo_items (booking_id, service_id, therapist_id, room_id, display_order, date, start_time, commission_weight, base_share_amount)
  VALUES (pg_temp.b(bk), ('70900000-0000-0000-0000-0000000f000' || svc)::uuid, pg_temp.t(ther), pg_temp.r(rm), ord,
          (SELECT date FROM bookings WHERE id = pg_temp.b(bk)), t, w, share) $$;
-- the lines of a booking, one text: order:person@start-end/room share xweight
CREATE FUNCTION pg_temp.ls(bk uuid) RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE(string_agg(display_order || ':' || COALESCE(right(therapist_id::text, 1), '-') || '@' || start_time || '-' || end_time || '/' || COALESCE(right(room_id::text, 1), '-') || ' ' || base_share_amount || 'x' || commission_weight, ' ' ORDER BY display_order), '-')
    FROM booking_combo_items WHERE booking_id = bk $$;

-- Combo bookings: Asha 17-18 (room 1), Bina 18-19 (room 2), Asha 19-20 (room 1). 1..4 start 17:00 on their own day.
-- 1: plain move.  2: move to a new main person (Chitra, senior tier).  3: Bina is busy at the new time.  4: midnight.
SELECT pg_temp.mk(1, 1), pg_temp.mk(2, 1), pg_temp.mk(3, 1), pg_temp.mk(4, 1);
SELECT pg_temp.ln(n, 1, 2, 1, 1, '17:00', 1000, 1), pg_temp.ln(n, 2, 3, 2, 2, '18:00', 800, 1.5), pg_temp.ln(n, 3, 2, 1, 1, '19:00', 1000, 1) FROM generate_series(1, 4) n;
-- Bina has her own booking on day 3 at 20:00-23:00: a +2h move puts her line at 20:00-21:00 there.
SELECT pg_temp.mk(7, 2, '20:00', 3);
UPDATE bookings SET room_id = pg_temp.r(3) WHERE id = pg_temp.b(7);

DO $$
DECLARE v_new uuid; v_old text; v_total numeric;
BEGIN
  -- AC1: +2h keeps three lines, same people / rooms / lengths / shares / weights, each 2h later; the old booking is Cancelled and keeps its lines.
  v_old := pg_temp.ls(pg_temp.b(1));
  v_new := pg_temp.rs(1, pg_temp.day(1), '19:00', 1);
  RAISE WARNING 'AC1 before: % | after: %', v_old, pg_temp.ls(v_new);
  ASSERT pg_temp.ls(v_new) = '1:1@19:00:00-20:00:00/1 1000.00x1.00 2:2@20:00:00-21:00:00/2 800.00x1.50 3:1@21:00:00-22:00:00/1 1000.00x1.00', 'AC1 lines ' || pg_temp.ls(v_new);
  ASSERT (SELECT status FROM bookings WHERE id = pg_temp.b(1)) = 'Cancelled', 'AC1 old cancelled';
  ASSERT pg_temp.ls(pg_temp.b(1)) = v_old, 'AC1 old booking keeps its own lines';
  ASSERT (SELECT count(*) FROM booking_combo_items WHERE booking_id = v_new AND availability_override_reason IS NOT NULL) = 0, 'AC1 no override left';
  -- AC5: the total is the sum of the line shares, before and after
  ASSERT (SELECT base_amount FROM bookings WHERE id = pg_temp.b(1)) = (SELECT sum(base_share_amount) FROM booking_combo_items WHERE booking_id = pg_temp.b(1)), 'AC5 old total';
  ASSERT (SELECT base_amount FROM bookings WHERE id = v_new) = (SELECT sum(base_share_amount) FROM booking_combo_items WHERE booking_id = v_new), 'AC5 new total';
  ASSERT (SELECT final_amount FROM bookings WHERE id = v_new) = 2800, 'AC5 new final';

  -- AC2: moved into Chitra's column (senior tier: massage 1500): Asha's two lines go to Chitra and are re-priced, Bina's line stays with Bina.
  v_new := pg_temp.rs(2, pg_temp.day(2), '19:00', 3);
  RAISE WARNING 'AC2 before: % | after: %', pg_temp.ls(pg_temp.b(2)), pg_temp.ls(v_new);
  ASSERT pg_temp.ls(v_new) = '1:3@19:00:00-20:00:00/1 1500.00x1.00 2:2@20:00:00-21:00:00/2 800.00x1.50 3:3@21:00:00-22:00:00/1 1500.00x1.00', 'AC2 lines ' || pg_temp.ls(v_new);
  ASSERT (SELECT base_amount FROM bookings WHERE id = v_new) = 3800 AND (SELECT final_amount FROM bookings WHERE id = v_new) = 3800, 'AC5 re-priced total ' || (SELECT base_amount || '/' || final_amount FROM bookings WHERE id = v_new);
  ASSERT pg_temp.ls(pg_temp.b(2)) LIKE '1:1@17:00:00-18:00:00/1 1000.00x1.00%', 'AC2 old booking keeps its lines';
END $$;

-- AC3: Bina is busy at the new time -> whole call refused, nothing written (the original and its lines unchanged).
SELECT pg_temp.no('AC3 Bina busy', '23P01', 3, pg_temp.day(3), '19:00', 1);
DO $$ BEGIN ASSERT (SELECT count(*) FROM booking_combo_items WHERE booking_id IN (SELECT id FROM bookings WHERE customer_name = 'ZZ709 guest 3')) = 3, 'AC3 still 3 lines in total (no copy)'; END $$;
-- AC3: a line that ends at/after midnight -> P0706, nothing written.
SELECT pg_temp.no('AC3 past midnight', 'P0706', 4, pg_temp.day(4), '22:00', 1);
SELECT pg_temp.no('AC3 ends exactly at midnight', 'P0706', 4, pg_temp.day(4), '21:00', 3);

ROLLBACK;
\echo 'ZNLY-709 510: ALL PASSED'
