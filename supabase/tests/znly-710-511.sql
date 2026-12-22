-- ZNLY-710 (migration 511): a Cancelled / No Show combo booking stops holding its people's time in excl_combo_item_therapist_overlap.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ710 test fixture', true);

INSERT INTO organizations (id, name, code, slug, settings) VALUES ('71000000-0000-0000-0000-00000000000a', 'ZZ710 A', 'ZZ710A', 'zz710-a', '{}'::jsonb);
INSERT INTO organizations (id, name, code, slug, settings, allow_staff_overlap) VALUES ('71000000-0000-0000-0000-00000000000b', 'ZZ710 B', 'ZZ710B', 'zz710-b', '{}'::jsonb, true);
INSERT INTO branches (id, name, org_id, is_active) VALUES
  ('71000000-0000-0000-0000-0000000000a1', 'ZZ710 A1', '71000000-0000-0000-0000-00000000000a', true),
  ('71000000-0000-0000-0000-0000000000b1', 'ZZ710 B1', '71000000-0000-0000-0000-00000000000b', true);
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES
  ('71000000-0000-0000-0000-0000000e0001', '71000000-0000-0000-0000-0000000000a1', 'ZZ710 Room 1', 5, true),
  ('71000000-0000-0000-0000-0000000e0002', '71000000-0000-0000-0000-0000000000b1', 'ZZ710 Room B', 5, true);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type) VALUES
  ('71000000-0000-0000-0000-0000000f0001', 'ZZ710 Combo', 180, 2800, '71000000-0000-0000-0000-00000000000a', 'fixed'),
  ('71000000-0000-0000-0000-0000000f0002', 'ZZ710 Massage', 60, 1000, '71000000-0000-0000-0000-00000000000a', 'fixed'),
  ('71000000-0000-0000-0000-0000000f0003', 'ZZ710 Facial', 60, 800, '71000000-0000-0000-0000-00000000000a', 'fixed'),
  ('71000000-0000-0000-0000-0000000f0004', 'ZZ710 B Combo', 180, 2800, '71000000-0000-0000-0000-00000000000b', 'fixed'),
  ('71000000-0000-0000-0000-0000000f0005', 'ZZ710 B Massage', 60, 1000, '71000000-0000-0000-0000-00000000000b', 'fixed');
-- 1 Asha (the line person), 2 Bina, 3 Chitra (main people, so the bookings-level guards never meet the line person); 4 Dipa in org B
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active) VALUES
  ('71000000-0000-0000-0000-000000000001', '71000000-0000-0000-0000-0000000000a1', 'Asha',   'Female', '71000000-0000-0000-0000-00000000000a', true),
  ('71000000-0000-0000-0000-000000000002', '71000000-0000-0000-0000-0000000000a1', 'Bina',   'Female', '71000000-0000-0000-0000-00000000000a', true),
  ('71000000-0000-0000-0000-000000000003', '71000000-0000-0000-0000-0000000000a1', 'Chitra', 'Female', '71000000-0000-0000-0000-00000000000a', true),
  ('71000000-0000-0000-0000-000000000004', '71000000-0000-0000-0000-0000000000b1', 'Dipa',   'Female', '71000000-0000-0000-0000-00000000000b', true);
INSERT INTO auth.users (id, email) VALUES ('71000000-0000-0000-0000-000000000102', 'zz710-2@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility) VALUES
  ('71000000-0000-0000-0000-000000000102', 'zz710-2@example.test', 'ZZ Manager', 'manager', '71000000-0000-0000-0000-0000000000a1', '71000000-0000-0000-0000-00000000000a', 'email', 'all');

-- day n = Nepal today + n (n = 0 is today: No Show is only allowed up to today)
CREATE FUNCTION pg_temp.day(n int) RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date + n $$;
CREATE FUNCTION pg_temp.b(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('71000000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.t(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('71000000-0000-0000-0000-00000000000' || n)::uuid $$;
-- booking n: combo, main person `ther`, 17:00-20:00 on day `dayn`, Confirmed; org B when b_org
CREATE FUNCTION pg_temp.mk(n int, ther int, dayn int, b_org boolean DEFAULT false) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_d date := pg_temp.day(dayn); t time := '17:00';
BEGIN
  INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, end_time,
                        start_datetime, end_datetime, base_amount, discount_amount, final_amount, created_by, status, payment_status)
  VALUES (pg_temp.b(n),
          CASE WHEN b_org THEN '71000000-0000-0000-0000-0000000000b1' ELSE '71000000-0000-0000-0000-0000000000a1' END::uuid,
          CASE WHEN b_org THEN '71000000-0000-0000-0000-0000000e0002' ELSE '71000000-0000-0000-0000-0000000e0001' END::uuid,
          CASE WHEN b_org THEN '71000000-0000-0000-0000-0000000f0004' ELSE '71000000-0000-0000-0000-0000000f0001' END::uuid,
          pg_temp.t(ther), 'ZZ710 guest ' || n, '9800000710', v_d, t, t + interval '3 hours',
          (v_d + t) AT TIME ZONE 'Asia/Kathmandu', (v_d + t + interval '3 hours') AT TIME ZONE 'Asia/Kathmandu', 2800, 0, 2800,
          '71000000-0000-0000-0000-000000000102', 'Confirmed', 'unpaid');
END $$;
-- a combo line on booking bk, as the system writes it (the line trigger fills end_time / datetimes)
CREATE FUNCTION pg_temp.ln(bk int, ord int, svc int, ther int, t time) RETURNS void LANGUAGE sql AS $$
  INSERT INTO booking_combo_items (booking_id, service_id, therapist_id, room_id, display_order, date, start_time, commission_weight, base_share_amount)
  SELECT b.id, ('71000000-0000-0000-0000-0000000f000' || svc)::uuid, pg_temp.t(ther), b.room_id, ord, b.date, t, 1, 1000
    FROM bookings b WHERE b.id = pg_temp.b(bk) $$;
-- run `sql`; expect a refusal whose message starts with `code` or whose SQLSTATE is `code`. Returns the message.
CREATE FUNCTION pg_temp.no(label text, code text, sql text, as_manager boolean DEFAULT false) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    IF as_manager THEN
      PERFORM set_config('request.jwt.claims', json_build_object('sub', '71000000-0000-0000-0000-000000000102', 'role', 'authenticated')::text, true);
      SET LOCAL ROLE authenticated;
    END IF;
    EXECUTE sql;
    RAISE EXCEPTION 'FAIL %: expected %, it was saved', label, code;
  EXCEPTION WHEN others THEN
    RESET ROLE;
    IF SQLERRM LIKE 'FAIL %' THEN RAISE; END IF;
    IF SQLERRM NOT LIKE code || '%' AND SQLSTATE <> code THEN RAISE EXCEPTION 'FAIL %: expected %, got % (%)', label, code, SQLERRM, SQLSTATE; END IF;
    RAISE WARNING '% refused as expected: % (%)', label, SQLERRM, SQLSTATE;
    RETURN SQLERRM;
  END;
END $$;

-- AC1 Cancelled: booking 1 (main Chitra) has Asha's line 17-18 on day 1. Cancel it; booking 2 (main Bina) takes Asha at 17-18 as a combo line.
SELECT pg_temp.mk(1, 3, 1), pg_temp.mk(2, 2, 1);
SELECT pg_temp.ln(1, 1, 2, 1, '17:00');
UPDATE bookings SET status = 'Cancelled' WHERE id = pg_temp.b(1);
SELECT pg_temp.ln(2, 1, 2, 1, '17:00');
DO $$ BEGIN ASSERT (SELECT count(*) FROM booking_combo_items WHERE booking_id = pg_temp.b(2) AND therapist_id = pg_temp.t(1)) = 1, 'AC1 cancelled: new line saved'; END $$;
\echo 'AC1 Cancelled: new combo line accepted'

-- AC1 No Show: the same, today (a No Show cannot be in the future).
SELECT pg_temp.mk(3, 3, 0), pg_temp.mk(4, 2, 0);
SELECT pg_temp.ln(3, 1, 2, 1, '17:00');
UPDATE bookings SET status = 'No Show' WHERE id = pg_temp.b(3);
SELECT pg_temp.ln(4, 1, 2, 1, '17:00');
DO $$ BEGIN ASSERT (SELECT count(*) FROM booking_combo_items WHERE booking_id = pg_temp.b(4) AND therapist_id = pg_temp.t(1)) = 1, 'AC1 no show: new line saved'; END $$;
\echo 'AC1 No Show: new combo line accepted'

DO $$
BEGIN
  ASSERT (SELECT bool_and(NOT booking_active) FROM booking_combo_items WHERE booking_id IN (pg_temp.b(1), pg_temp.b(3))), 'AC1 old lines inactive';
  ASSERT (SELECT bool_and(booking_active) FROM booking_combo_items WHERE booking_id IN (pg_temp.b(2), pg_temp.b(4))), 'AC1 new lines active';
  ASSERT (SELECT bool_and(start_datetime IS NOT NULL) FROM booking_combo_items WHERE booking_id IN (pg_temp.b(1), pg_temp.b(3))), 'AC1 old lines keep their times';
END $$;

-- AC2: a live combo still refuses an overlapping combo line for the same person (booking 5 live, booking 6 tries Asha 17:30).
SELECT pg_temp.mk(5, 3, 5), pg_temp.mk(6, 2, 5);
SELECT pg_temp.ln(5, 1, 2, 1, '17:00');
SELECT pg_temp.no('AC2 live overlap', '23P01', $q$SELECT pg_temp.ln(6, 1, 2, 1, '17:30')$q$);
-- the status-aware trigger answers first; with it off (inside this rolled-back transaction) the EXCLUDE alone still refuses
ALTER TABLE booking_combo_items DISABLE TRIGGER trg_booking_combo_item_therapist_conflict_check;
SELECT pg_temp.no('AC2 live overlap, EXCLUDE alone', 'conflicting key value violates exclusion constraint "excl_combo_item_therapist_overlap"', $q$SELECT pg_temp.ln(6, 1, 2, 1, '17:30')$q$);
ALTER TABLE booking_combo_items ENABLE TRIGGER trg_booking_combo_item_therapist_conflict_check;
DO $$ BEGIN
  ASSERT (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'excl_combo_item_therapist_overlap')
       = 'EXCLUDE USING gist (therapist_id WITH =, tstzrange(start_datetime, end_datetime) WITH &&) WHERE (((therapist_id IS NOT NULL) AND (start_datetime IS NOT NULL) AND (NOT allows_overlap) AND booking_active))',
         'AC2 constraint shape ' || (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'excl_combo_item_therapist_overlap');
END $$;
-- AC2: an allows_overlap org is still exempt: Dipa on two live overlapping combo lines in org B.
SELECT pg_temp.mk(8, 4, 5, true), pg_temp.mk(9, 4, 5, true);
SELECT pg_temp.ln(8, 1, 5, 4, '17:00'), pg_temp.ln(9, 1, 5, 4, '17:30');
DO $$ BEGIN ASSERT (SELECT count(*) FROM booking_combo_items WHERE therapist_id = pg_temp.t(4)) = 2, 'AC2 allows_overlap org exempt'; END $$;
\echo 'AC2: live overlap refused, allows_overlap org exempt'

-- AC3: the signed-in manager cannot change booking_active directly (either way), not even on their own org's line.
SELECT pg_temp.no('AC3 set false', 'BOOKING_ACTIVE_PROTECTED', format('UPDATE booking_combo_items SET booking_active = false WHERE booking_id = %L', pg_temp.b(5)), true);
SELECT pg_temp.no('AC3 set true', 'BOOKING_ACTIVE_PROTECTED', format('UPDATE booking_combo_items SET booking_active = true WHERE booking_id = %L', pg_temp.b(1)), true);
-- an insert cannot choose it either: it is stamped from the booking
INSERT INTO booking_combo_items (booking_id, service_id, therapist_id, display_order, date, start_time, booking_active)
  SELECT pg_temp.b(1), '71000000-0000-0000-0000-0000000f0003', pg_temp.t(2), 2, date, '19:00', true FROM bookings WHERE id = pg_temp.b(1);
DO $$ BEGIN ASSERT NOT (SELECT booking_active FROM booking_combo_items WHERE booking_id = pg_temp.b(1) AND display_order = 2), 'AC3 insert stamped from the cancelled booking'; END $$;
\echo 'AC3: booking_active cannot be set directly'

-- AC4: booking 1 back to Confirmed while booking 2 now holds Asha 17-18 -> refused by the EXCLUDE; booking 1 stays Cancelled.
SELECT pg_temp.no('AC4 flip back', '23P01', format('UPDATE bookings SET status = %L WHERE id = %L', 'Confirmed', pg_temp.b(1)));
DO $$ BEGIN
  ASSERT (SELECT status FROM bookings WHERE id = pg_temp.b(1)) = 'Cancelled', 'AC4 still cancelled';
  ASSERT (SELECT bool_and(NOT booking_active) FROM booking_combo_items WHERE booking_id = pg_temp.b(1)), 'AC4 lines still inactive';
END $$;
-- and with the slot free again (booking 2 cancelled) the flip back works and the lines are active again
UPDATE bookings SET status = 'Cancelled' WHERE id = pg_temp.b(2);
UPDATE bookings SET status = 'Confirmed' WHERE id = pg_temp.b(1);
DO $$ BEGIN ASSERT (SELECT bool_and(booking_active) FROM booking_combo_items WHERE booking_id = pg_temp.b(1)), 'AC4 lines active again'; END $$;
\echo 'AC4: flip back refused while the slot is taken, allowed once free'

-- AC5: the 709 case. Booking 7 (main Asha): Asha 17-18, Bina 18-19, Asha 19-20; moved +2h, so the new Asha 19-20 overlaps the old one.
SELECT pg_temp.mk(7, 1, 7);
SELECT pg_temp.ln(7, 1, 2, 1, '17:00'), pg_temp.ln(7, 2, 3, 2, '18:00'), pg_temp.ln(7, 3, 2, 1, '19:00');
DO $$
DECLARE r jsonb; v_new uuid;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '71000000-0000-0000-0000-000000000102', 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r := public.reschedule_booking(pg_temp.b(7), pg_temp.day(7), '19:00', pg_temp.t(1), NULL, 'zz710 test');
  RESET ROLE;
  v_new := (r ->> 'id')::uuid;
  ASSERT (SELECT count(*) FROM booking_combo_items WHERE booking_id = v_new AND booking_active) = 3, 'AC5 three active new lines';
  ASSERT (SELECT string_agg(start_time::text, ',' ORDER BY display_order) FROM booking_combo_items WHERE booking_id = v_new) = '19:00:00,20:00:00,21:00:00', 'AC5 new times';
  ASSERT (SELECT count(*) FROM booking_combo_items WHERE booking_id = pg_temp.b(7) AND NOT booking_active
            AND start_datetime = (date + start_time) AT TIME ZONE 'Asia/Kathmandu' AND end_datetime = (date + end_time) AT TIME ZONE 'Asia/Kathmandu') = 3,
         'AC5 old lines inactive and keep their datetimes';
END $$;
\echo 'AC5: combo reschedule into its own old time works; old lines keep their times'

-- AC6: whole database: booking_active matches the booking's status, and no line with a date and start time lacks its datetimes.
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM booking_combo_items ci JOIN bookings b ON b.id = ci.booking_id WHERE ci.booking_active = (b.status IN ('Cancelled', 'No Show'))) = 0, 'AC6 booking_active matches status';
  ASSERT (SELECT count(*) FROM booking_combo_items WHERE start_datetime IS NULL AND date IS NOT NULL AND start_time IS NOT NULL) = 0, 'AC6 no NULL datetimes';
END $$;
\echo 'AC6: every line in step with its booking, no NULL datetimes'

ROLLBACK;
\echo 'ZNLY-710 511: ALL PASSED'
