-- ZNLY-710 (CodeRabbit Major on release #628): reschedule_booking (510 body, re-created by 511) must keep a combo booking's discount.
-- The first re-priced line (trg_combo_item_tier_reprice) caps the discount against the lines copied so far; the final reconciliation then
-- skipped the row when the base already matched, and capped against that reduced discount when it ran. Migration 515: the final step
-- caps the ORIGINAL discount against the completed total, and runs when either the base or the discount is off.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ710b test fixture', true);

INSERT INTO organizations (id, name, code, slug, settings) VALUES ('7100b000-0000-0000-0000-00000000000a', 'ZZ710b A', 'ZZ710BA', 'zz710b-a', '{}'::jsonb);
INSERT INTO branches (id, name, org_id, is_active) VALUES ('7100b000-0000-0000-0000-0000000000a1', 'ZZ710b A1', '7100b000-0000-0000-0000-00000000000a', true);
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES
  ('7100b000-0000-0000-0000-0000000e0001', '7100b000-0000-0000-0000-0000000000a1', 'ZZ710b Room 1', 1, true),
  ('7100b000-0000-0000-0000-0000000e0002', '7100b000-0000-0000-0000-0000000000a1', 'ZZ710b Room 2', 1, true);
INSERT INTO price_tiers (id, org_id, name) VALUES
  ('7100b000-0000-0000-0000-0000000a0001', '7100b000-0000-0000-0000-00000000000a', 'Senior'),
  ('7100b000-0000-0000-0000-0000000a0002', '7100b000-0000-0000-0000-00000000000a', 'Junior');
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type) VALUES
  ('7100b000-0000-0000-0000-0000000f0001', 'ZZ710b Combo', 180, 1600, '7100b000-0000-0000-0000-00000000000a', 'fixed'),
  ('7100b000-0000-0000-0000-0000000f0002', 'ZZ710b Massage', 60, 1000, '7100b000-0000-0000-0000-00000000000a', 'tiered'),
  ('7100b000-0000-0000-0000-0000000f0003', 'ZZ710b Scrub', 60, 600, '7100b000-0000-0000-0000-00000000000a', 'tiered'),
  ('7100b000-0000-0000-0000-0000000f0004', 'ZZ710b Facial', 60, 600, '7100b000-0000-0000-0000-00000000000a', 'fixed');
-- Senior: massage 700, scrub 900 (the CodeRabbit example). Junior: massage 300, scrub 400 (new total below the discount).
INSERT INTO service_tier_prices (service_id, price_tier_id, price_npr) VALUES
  ('7100b000-0000-0000-0000-0000000f0002', '7100b000-0000-0000-0000-0000000a0001', 700),
  ('7100b000-0000-0000-0000-0000000f0003', '7100b000-0000-0000-0000-0000000a0001', 900),
  ('7100b000-0000-0000-0000-0000000f0002', '7100b000-0000-0000-0000-0000000a0002', 300),
  ('7100b000-0000-0000-0000-0000000f0003', '7100b000-0000-0000-0000-0000000a0002', 400);
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, price_tier_id) VALUES
  ('7100b000-0000-0000-0000-000000000001', '7100b000-0000-0000-0000-0000000000a1', 'Asha',   'Female', '7100b000-0000-0000-0000-00000000000a', true, NULL),
  ('7100b000-0000-0000-0000-000000000002', '7100b000-0000-0000-0000-0000000000a1', 'Bina',   'Female', '7100b000-0000-0000-0000-00000000000a', true, NULL),
  ('7100b000-0000-0000-0000-000000000003', '7100b000-0000-0000-0000-0000000000a1', 'Chitra', 'Female', '7100b000-0000-0000-0000-00000000000a', true, '7100b000-0000-0000-0000-0000000a0001'),
  ('7100b000-0000-0000-0000-000000000004', '7100b000-0000-0000-0000-0000000000a1', 'Dipa',   'Female', '7100b000-0000-0000-0000-00000000000a', true, '7100b000-0000-0000-0000-0000000a0002');
INSERT INTO auth.users (id, email) VALUES ('7100b000-0000-0000-0000-000000000102', 'zz710b-2@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility) VALUES
  ('7100b000-0000-0000-0000-000000000102', 'zz710b-2@example.test', 'ZZ Manager', 'manager', '7100b000-0000-0000-0000-0000000000a1', '7100b000-0000-0000-0000-00000000000a', 'email', 'all');

CREATE FUNCTION pg_temp.day(n int) RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date + 20 + n $$;
CREATE FUNCTION pg_temp.b(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('7100b000-0000-0000-0000-0000000b' || lpad(n::text, 4, '0'))::uuid $$;
CREATE FUNCTION pg_temp.t(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('7100b000-0000-0000-0000-00000000000' || n)::uuid $$;
CREATE FUNCTION pg_temp.r(n int) RETURNS uuid LANGUAGE sql AS $$ SELECT ('7100b000-0000-0000-0000-0000000e000' || n)::uuid $$;
-- combo booking n, main person Asha, 17:00 + `len` hours on `d`, base / discount as given, status / payment as given
CREATE FUNCTION pg_temp.mk(n int, base numeric, disc numeric, d date DEFAULT NULL, t time DEFAULT '17:00', len int DEFAULT 3,
                           st text DEFAULT 'Confirmed', pay text DEFAULT 'unpaid', extra int DEFAULT 0) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_d date := COALESCE(d, pg_temp.day(n)); v_e time := t + make_interval(hours => len, mins => extra);
BEGIN
  PERFORM set_config('app.extra_ok', 'on', true);  -- a fixture may carry extra minutes, as reschedule_booking's copy does
  INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, end_time,
                        start_datetime, end_datetime, base_amount, discount_amount, final_amount, created_by, status, payment_status, extra_minutes)
  VALUES (pg_temp.b(n), '7100b000-0000-0000-0000-0000000000a1', pg_temp.r(1), '7100b000-0000-0000-0000-0000000f0001', pg_temp.t(1),
          'ZZ710b guest ' || n, '9800000710', v_d, t, v_e, (v_d + t) AT TIME ZONE 'Asia/Kathmandu', (v_d + v_e) AT TIME ZONE 'Asia/Kathmandu',
          base, disc, base - disc, '7100b000-0000-0000-0000-000000000102', st::booking_status, pay, extra);
  PERFORM set_config('app.extra_ok', '', true);
END $$;
-- a combo line, as the system would write it: the line trigger fills end_time / datetimes
CREATE FUNCTION pg_temp.ln(bk int, ord int, svc int, ther int, rm int, t time, share numeric) RETURNS void LANGUAGE sql AS $$
  INSERT INTO booking_combo_items (booking_id, service_id, therapist_id, room_id, display_order, date, start_time, commission_weight, base_share_amount)
  VALUES (pg_temp.b(bk), ('7100b000-0000-0000-0000-0000000f000' || svc)::uuid, pg_temp.t(ther), pg_temp.r(rm), ord,
          (SELECT date FROM bookings WHERE id = pg_temp.b(bk)), t, 1, share) $$;
-- money of a booking: base/discount/final, and the line shares
CREATE FUNCTION pg_temp.m(bk uuid) RETURNS text LANGUAGE sql AS $$
  SELECT base_amount::int || '/' || discount_amount::int || '/' || final_amount::int || ' lines ' ||
         COALESCE((SELECT string_agg(base_share_amount::int::text, '+' ORDER BY display_order) FROM booking_combo_items WHERE booking_id = bk), '-')
    FROM bookings WHERE id = bk $$;
CREATE TEMP TABLE fails (label text);
-- reschedule as the signed-in manager; returns the new booking id
CREATE FUNCTION pg_temp.rs(bk int, nd date, ns time, ther int) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '7100b000-0000-0000-0000-000000000102', 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  r := public.reschedule_booking(pg_temp.b(bk), nd, ns, pg_temp.t(ther), NULL, 'zz710b test');
  RESET ROLE;
  RETURN (r ->> 'id')::uuid;
END $$;
-- one case: reschedule booking `bk` to 17:00 on day 30+bk with person `ther`; the new booking's money must be `want`
CREATE FUNCTION pg_temp.ok(label text, bk int, ther int, want text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_new uuid; got text;
BEGIN
  v_new := pg_temp.rs(bk, pg_temp.day(30 + bk), '17:00', ther);
  got := pg_temp.m(v_new);
  IF got IS DISTINCT FROM want THEN
    RAISE WARNING 'FAIL %: want %, got %', label, want, got;
    INSERT INTO pg_temp.fails VALUES (label);
  ELSE
    RAISE WARNING 'ok %: %', label, got;
  END IF;
END $$;

-- Fixtures (Asha = no tier, standard prices; Chitra = Senior; Dipa = Junior).
-- 1 CodeRabbit example: both lines are Asha's (the main person), 1000 + 600, discount 1000.
SELECT pg_temp.mk(1, 1600, 1000), pg_temp.ln(1, 1, 2, 1, 1, '17:00', 1000), pg_temp.ln(1, 2, 3, 1, 2, '18:00', 600);
-- 2 only the first line moves (Bina keeps hers): 1000 + 600 -> 700 + 600, discount 1000.
SELECT pg_temp.mk(2, 1600, 1000), pg_temp.ln(2, 1, 2, 1, 1, '17:00', 1000), pg_temp.ln(2, 2, 4, 2, 2, '18:00', 600);
-- 3 the discount is larger than the new total: 1000 + 600 -> 300 + 400 (Dipa), discount 1500 -> capped at 700.
SELECT pg_temp.mk(3, 1600, 1500), pg_temp.ln(3, 1, 2, 1, 1, '17:00', 1000), pg_temp.ln(3, 2, 3, 1, 2, '18:00', 600);
-- 4 no discount.
SELECT pg_temp.mk(4, 1600, 0), pg_temp.ln(4, 1, 2, 1, 1, '17:00', 1000), pg_temp.ln(4, 2, 3, 1, 2, '18:00', 600);
-- 5 staggered: Asha 17-18, Bina 18:30-19:30, Asha 19:30-20:30; 1000 + 600 + 600 -> 700 + 600 + 900 (the total stays 2200), discount 1000.
SELECT pg_temp.mk(5, 2200, 1000, NULL, '17:00', 4), pg_temp.ln(5, 1, 2, 1, 1, '17:00', 1000), pg_temp.ln(5, 2, 4, 2, 2, '18:30', 600), pg_temp.ln(5, 3, 3, 1, 1, '19:30', 600);
-- 6 extended by 30 minutes: as 1, extra minutes kept.
SELECT pg_temp.mk(6, 1600, 1000, NULL, '17:00', 2, extra => 30), pg_temp.ln(6, 1, 2, 1, 1, '17:00', 1000), pg_temp.ln(6, 2, 3, 1, 2, '18:00', 600);
-- 7 in progress today (moved to a later day): as 1.
SELECT pg_temp.mk(7, 1600, 1000, (now() AT TIME ZONE 'Asia/Kathmandu')::date, '06:00', 2, 'In-Progress'),
       pg_temp.ln(7, 1, 2, 1, 1, '06:00', 1000), pg_temp.ln(7, 2, 3, 1, 2, '07:00', 600);
-- 8 a plain move by the same person: nothing re-priced, the discount stays.
SELECT pg_temp.mk(8, 1600, 1000), pg_temp.ln(8, 1, 2, 1, 1, '17:00', 1000), pg_temp.ln(8, 2, 3, 1, 2, '18:00', 600);
-- 9 / 10 paid / part paid: refused, the row does not change.
SELECT pg_temp.mk(9, 1600, 1000, pay => 'paid'), pg_temp.ln(9, 1, 2, 1, 1, '17:00', 1000), pg_temp.ln(9, 2, 3, 1, 2, '18:00', 600);
SELECT pg_temp.mk(10, 1600, 1000, pay => 'partial'), pg_temp.ln(10, 1, 2, 1, 1, '17:00', 1000), pg_temp.ln(10, 2, 3, 1, 2, '18:00', 600);

SELECT pg_temp.ok('1 example (both lines move)',        1, 3, '1600/1000/600 lines 700+900');
SELECT pg_temp.ok('2 first line moves only',            2, 3, '1300/1000/300 lines 700+600');
SELECT pg_temp.ok('3 discount above the new total',     3, 4, '700/700/0 lines 300+400');
SELECT pg_temp.ok('4 no discount',                      4, 3, '1600/0/1600 lines 700+900');
SELECT pg_temp.ok('5 staggered, same total',            5, 3, '2200/1000/1200 lines 700+600+900');
SELECT pg_temp.ok('6 extended',                         6, 3, '1600/1000/600 lines 700+900');
SELECT pg_temp.ok('7 in progress',                      7, 3, '1600/1000/600 lines 700+900');
SELECT pg_temp.ok('8 same person, nothing re-priced',   8, 1, '1600/1000/600 lines 1000+600');

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_temp.fails) THEN
    RAISE EXCEPTION 'FAIL: % case(s): %', (SELECT count(*) FROM pg_temp.fails), (SELECT string_agg(label, '; ') FROM pg_temp.fails);
  END IF;
  ASSERT (SELECT extra_minutes FROM bookings WHERE customer_name = 'ZZ710b guest 6' AND id <> pg_temp.b(6)) = 30, '6 extra minutes kept';
  -- the originals keep their own money (they are only cancelled)
  ASSERT pg_temp.m(pg_temp.b(1)) = '1600/1000/600 lines 1000+600', 'original 1 unchanged: ' || pg_temp.m(pg_temp.b(1));
  ASSERT (SELECT status FROM bookings WHERE id = pg_temp.b(1)) = 'Cancelled', 'original 1 cancelled';
END $$;

-- 9 / 10: paid and part-paid bookings are refused and do not change.
DO $$
DECLARE n int; before text; n_before int;
BEGIN
  FOREACH n IN ARRAY ARRAY[9, 10] LOOP
    before := pg_temp.m(pg_temp.b(n)) || (SELECT status::text || payment_status FROM bookings WHERE id = pg_temp.b(n));
    n_before := (SELECT count(*) FROM bookings);
    BEGIN
      PERFORM pg_temp.rs(n, pg_temp.day(30 + n), '17:00', 3);
      RAISE EXCEPTION 'FAIL paid %: it was rescheduled', n;
    EXCEPTION WHEN others THEN
      RESET ROLE;
      IF SQLERRM LIKE 'FAIL %' THEN RAISE; END IF;
      IF SQLERRM NOT LIKE 'BOOKING_PAID%' THEN RAISE EXCEPTION 'FAIL paid %: expected BOOKING_PAID, got %', n, SQLERRM; END IF;
    END;
    IF pg_temp.m(pg_temp.b(n)) || (SELECT status::text || payment_status FROM bookings WHERE id = pg_temp.b(n)) <> before
       OR (SELECT count(*) FROM bookings) <> n_before THEN
      RAISE EXCEPTION 'FAIL paid %: the row changed', n;
    END IF;
  END LOOP;
END $$;

ROLLBACK;
\echo 'ZNLY-710b: ALL PASSED'
