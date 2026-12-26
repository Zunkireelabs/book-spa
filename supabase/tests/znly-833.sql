-- ZNLY-833 (migration 541): online booking is refused in a part-day location block and in a blocked room.
-- Scratch / CI database only. Everything runs in ONE transaction and ROLLS BACK.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ833 test fixture', true);

-- A = spa (rooms on), B = beauty (rooms off)
INSERT INTO organizations (id, name, code, slug, industry_type, settings, marketplace_booking_enabled, require_customer_phone) VALUES
  ('83300000-0000-0000-0000-00000000000a', 'ZZ833 A', 'ZZ833A', 'zz833-a', 'spa',    '{"customer_reschedule_enabled": true, "customer_reschedule_cutoff_hours": 1}', true, false),
  ('83300000-0000-0000-0000-00000000000b', 'ZZ833 B', 'ZZ833B', 'zz833-b', 'beauty', '{"customer_reschedule_enabled": true, "customer_reschedule_cutoff_hours": 1}', true, false);
INSERT INTO branches (id, name, org_id, is_active, phone, open_time, close_time, advance_booking_days) VALUES
  ('83300000-0000-0000-0000-0000000000a1', 'ZZ833 A1', '83300000-0000-0000-0000-00000000000a', true, '015550833', '06:00', '23:00', 200),
  ('83300000-0000-0000-0000-0000000000b1', 'ZZ833 B1', '83300000-0000-0000-0000-00000000000b', true, '015550834', '06:00', '23:00', 200);
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES
  ('83300000-0000-0000-0000-0000000e00a1', '83300000-0000-0000-0000-0000000000a1', 'ZZ833 R1', 2, true),
  ('83300000-0000-0000-0000-0000000e00a2', '83300000-0000-0000-0000-0000000000a1', 'ZZ833 R2', 1, true);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, is_couple, price_type) VALUES
  ('83300000-0000-0000-0000-0000000f00a1', 'ZZ833 Cut', 60, 1000, '83300000-0000-0000-0000-00000000000a', false, 'fixed'),
  ('83300000-0000-0000-0000-0000000f00a2', 'ZZ833 Couple', 60, 2000, '83300000-0000-0000-0000-00000000000a', true, 'fixed'),
  ('83300000-0000-0000-0000-0000000f00b1', 'ZZ833 Cut B', 60, 1000, '83300000-0000-0000-0000-00000000000b', false, 'fixed');
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff, show_online) VALUES
  ('83300000-0000-0000-0000-000000000001', '83300000-0000-0000-0000-0000000000a1', 'Asha',  'Female', '83300000-0000-0000-0000-00000000000a', true, true, true),
  ('83300000-0000-0000-0000-000000000002', '83300000-0000-0000-0000-0000000000a1', 'Bina',  'Female', '83300000-0000-0000-0000-00000000000a', true, true, true),
  ('83300000-0000-0000-0000-000000000003', '83300000-0000-0000-0000-0000000000b1', 'Chitra','Female', '83300000-0000-0000-0000-00000000000b', true, true, true);

CREATE FUNCTION pg_temp.day(n int) RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Kathmandu')::date + 3 + n $$;
CREATE FUNCTION pg_temp.eq(label text, want text, got text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF want IS DISTINCT FROM got THEN RAISE EXCEPTION 'FAIL %: want %, got %', label, COALESCE(want, 'NULL'), COALESCE(got, 'NULL'); END IF; END $$;
-- a block on branch org ('a'/'b'); room 0 = whole location, else R1/R2
CREATE FUNCTION pg_temp.block(org text, d int, t time, mins int, room int DEFAULT 0, freq text DEFAULT NULL, iv int DEFAULT 1, until_ int DEFAULT NULL, cnt int DEFAULT NULL,
                              prevent boolean DEFAULT true, cancelled boolean DEFAULT false, th int DEFAULT NULL, series uuid DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO manual_blocks (org_id, branch_id, room_id, therapist_id, block_date, start_time, duration_minutes, recurrence_freq, recurrence_interval, recurrence_end_date,
                             recurrence_count, prevent_online_booking, is_cancelled, series_id)
  VALUES (('83300000-0000-0000-0000-00000000000' || org)::uuid, ('83300000-0000-0000-0000-0000000000' || org || '1')::uuid,
          CASE WHEN room > 0 THEN ('83300000-0000-0000-0000-0000000e00a' || room)::uuid END, CASE WHEN th IS NOT NULL THEN ('83300000-0000-0000-0000-00000000000' || th)::uuid END,
          pg_temp.day(d), t, mins, freq, iv, CASE WHEN until_ IS NOT NULL THEN pg_temp.day(until_) END, cnt, prevent, cancelled, series) $$;
-- one online booking; answers 'ok:<room name or ->' or the error code. room 0 = auto. th 0 = any.
CREATE FUNCTION pg_temp.mk(org text, d int, t time, room int DEFAULT 0, th int DEFAULT 0, th2 int DEFAULT 0, room2 int DEFAULT 0) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r jsonb; ids uuid[]; ov jsonb;
BEGIN
  IF th > 0 THEN ids := ARRAY[('83300000-0000-0000-0000-00000000000' || th)::uuid]; END IF;
  IF th2 > 0 THEN ids := ids || ('83300000-0000-0000-0000-00000000000' || th2)::uuid; END IF;
  IF room2 > 0 THEN ov := jsonb_build_object(ids[2]::text, '83300000-0000-0000-0000-0000000e00a' || room2); END IF;
  r := public.public_create_booking('zz833-' || org, ('83300000-0000-0000-0000-0000000000' || org || '1')::uuid,
         ('83300000-0000-0000-0000-0000000f00' || org || CASE WHEN th2 > 0 THEN 2 ELSE 1 END)::uuid, pg_temp.day(d), t, 'ZZ833 guest', 'alice@zz833.test', '9800083301', 'Female', NULL, NULL,
         ids, CASE WHEN room > 0 THEN ('83300000-0000-0000-0000-0000000e00a' || room)::uuid END, ov, NULL);
  RETURN CASE WHEN (r->>'success')::boolean THEN 'ok:' || COALESCE(right(r->'booking'->>'room_name_snapshot', 2), '-') ELSE r->>'error_code' END;
END $$;
CREATE FUNCTION pg_temp.clear() RETURNS void LANGUAGE sql AS $$
  DELETE FROM manual_blocks WHERE org_id::text LIKE '83300000%';
  DELETE FROM bookings WHERE branch_id::text LIKE '83300000%' $$;

-- ── AC6: grants ──
DO $$
DECLARE r text; f text := 'public._online_blocks(uuid,date,time without time zone,integer)';
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    PERFORM pg_temp.eq('AC6 ' || r || ' cannot run the helper', 'false', has_function_privilege(r, f, 'EXECUTE')::text);
  END LOOP;
  PERFORM pg_temp.eq('AC6 PUBLIC cannot run the helper', 'false', (SELECT EXISTS (SELECT 1 FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
                                                                WHERE p.oid = f::regprocedure AND a.grantee = 0)::text));
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    PERFORM pg_temp.eq('AC6 ' || r || ' still cannot create', 'false', has_function_privilege(r, 'public.public_create_booking(text,uuid,uuid,date,time without time zone,text,text,text,text,text,text,uuid[],uuid,jsonb,uuid)', 'EXECUTE')::text);
    PERFORM pg_temp.eq('AC6 ' || r || ' still cannot move', 'false', has_function_privilege(r, 'public.marketplace_reschedule_booking(text,text,text,uuid,date,time without time zone,uuid,numeric,text[],timestamptz)', 'EXECUTE')::text);
  END LOOP;
END $$;

-- ── AC5: no block, same answers ──
SELECT pg_temp.eq('AC5 no block, rooms on', 'ok:R1', pg_temp.mk('a', 0, '10:00'));
SELECT pg_temp.eq('AC5 no block, rooms off', 'ok:-', pg_temp.mk('b', 0, '10:00'));
SELECT pg_temp.clear();

-- ── AC1: part-day location block (13:00-14:00), any and named professional, rooms on and off; touching edges ──
SELECT pg_temp.block('a', 0, '13:00', 60), pg_temp.block('b', 0, '13:00', 60);
SELECT pg_temp.eq('AC1 ' || o || ' ' || t || ' th' || th, want, CASE WHEN pg_temp.mk(o, 0, t::time, 0, th) LIKE 'ok:%' THEN 'ok' ELSE 'ROOMS_FULL' END)
  FROM (VALUES ('a', 1), ('b', 3)) s(o, named), LATERAL (VALUES (0), (s.named)) p(th),
       (VALUES ('12:00', 'ok'), ('14:00', 'ok')) v(t, want) WHERE p.th = 0;   -- touching edges are allowed
SELECT pg_temp.eq('AC1 ' || o || ' ' || t || ' th' || th, 'ROOMS_FULL', pg_temp.mk(o, 0, t::time, 0, th))
  FROM (VALUES ('a', 1), ('b', 3)) s(o, named), LATERAL (VALUES (0), (s.named)) p(th), (VALUES ('12:15'), ('13:00'), ('13:45')) v(t);
SELECT pg_temp.eq('AC1 explicit room too', 'ROOMS_FULL', pg_temp.mk('a', 0, '13:00', 2));
SELECT pg_temp.eq('AC1 another day is free', 'ok:R1', pg_temp.mk('a', 1, '13:00'));
SELECT pg_temp.clear();

-- ── AC2: blocked rooms ──
SELECT pg_temp.block('a', 0, '13:00', 60, 1);
SELECT pg_temp.eq('AC2 auto skips the blocked room', 'ok:R2', pg_temp.mk('a', 0, '13:00'));
SELECT pg_temp.eq('AC2 none left (R2 now full)', 'ROOMS_FULL', pg_temp.mk('a', 0, '13:30'));
SELECT pg_temp.eq('AC2 chosen blocked room', 'ROOM_FULL', pg_temp.mk('a', 0, '13:00', 1));
SELECT pg_temp.eq('AC2 chosen blocked room, edge', 'ok:R1', pg_temp.mk('a', 0, '14:00', 1));
SELECT pg_temp.clear();
SELECT pg_temp.block('a', 0, '13:00', 60, 1);
SELECT pg_temp.eq('AC2 couple: second person''s chosen room is blocked', 'ROOM_FULL', pg_temp.mk('a', 0, '13:00', 2, 1, 2, 1));
SELECT pg_temp.eq('AC2 couple: auto room skips the blocked one', 'ok:R2', pg_temp.mk('a', 0, '13:00', 0, 1, 2));
SELECT pg_temp.block('a', 0, '13:00', 60, 2);
SELECT pg_temp.eq('AC2 every room blocked', 'ROOMS_FULL', pg_temp.mk('a', 0, '13:00'));
SELECT pg_temp.clear();

-- ── AC3: what counts; and the helper agrees with the free-times read (521) for every day x start x room ──
SELECT pg_temp.block('a', 1, '09:00', 60, 0, 'daily', 2, NULL, 4);                                   -- every 2nd day, 4 times
SELECT pg_temp.block('a', 2, '11:00', 90, 1, 'weekly', 1, 20);                                       -- weekly until day 20
SELECT pg_temp.block('a', 3, '15:00', 45, 0, 'monthly', 1, NULL, NULL, true, false, NULL, '83300000-0000-0000-0000-0000000000e1');
INSERT INTO manual_block_exceptions (series_id, exception_date) VALUES ('83300000-0000-0000-0000-0000000000e1', (pg_temp.day(3) + interval '1 month')::date);
SELECT pg_temp.block('a', 4, '10:00', 60, 2, 'daily', 1, 8, NULL, true, false, NULL, '83300000-0000-0000-0000-0000000000e2');
INSERT INTO manual_block_exceptions (series_id, exception_date) VALUES ('83300000-0000-0000-0000-0000000000e2', pg_temp.day(6));
SELECT pg_temp.block('a', 5, '12:00', 60, 0, NULL, 1, NULL, NULL, false);                            -- does not prevent online booking
SELECT pg_temp.block('a', 5, '14:00', 60, 0, NULL, 1, NULL, NULL, true, true);                       -- cancelled
SELECT pg_temp.block('a', 5, '16:00', 60, 0, NULL, 1, NULL, NULL, true, false, 1);                   -- a staff block is not a location block
SELECT pg_temp.block('a', 7, '22:00', 300);                                                          -- runs past midnight
DO $$
DECLARE n_diff int; n_hit int; first_ text;
BEGIN
  WITH rd AS MATERIALIZED (SELECT * FROM public._public_check_branch_bookings_range_impl('83300000-0000-0000-0000-0000000000a1', pg_temp.day(0), pg_temp.day(75), NULL::uuid, NULL::int) WHERE source = 'block'),
  g AS (SELECT d, s, r.id AS room FROM generate_series(0, 75) d, generate_series(0, 1425, 15) s, rooms r WHERE r.branch_id = '83300000-0000-0000-0000-0000000000a1'),
  c AS (SELECT g.*,
          EXISTS (SELECT 1 FROM public._online_blocks('83300000-0000-0000-0000-0000000000a1', pg_temp.day(g.d), make_time(g.s / 60, g.s % 60, 0), 60) k WHERE k.room_id IS NULL OR k.room_id = g.room) AS mine,
          EXISTS (SELECT 1 FROM rd WHERE rd.booking_date = pg_temp.day(g.d) AND rd.room_id = g.room AND extract(epoch FROM rd.start_time) / 60 < g.s + 60 AND extract(epoch FROM rd.start_time) / 60 + rd.duration_minutes > g.s) AS theirs
        FROM g)
  SELECT count(*) FILTER (WHERE mine IS DISTINCT FROM theirs), count(*) FILTER (WHERE mine), min(format('day %s min %s', d, s)) FILTER (WHERE mine IS DISTINCT FROM theirs)
    INTO n_diff, n_hit, first_ FROM c;
  PERFORM pg_temp.eq('AC3 helper = free-times read (' || COALESCE(first_, '') || ')', '0', n_diff::text);
  PERFORM pg_temp.eq('AC3 the comparison saw blocked slots', 'true', (n_hit > 100)::text);
END $$;
SELECT pg_temp.eq('AC3 daily: 4th occurrence', 'ROOMS_FULL', pg_temp.mk('a', 7, '09:00'));
SELECT pg_temp.eq('AC3 daily: after the count', 'ok:R1', pg_temp.mk('a', 9, '09:00'));
SELECT pg_temp.eq('AC3 weekly room block', 'ROOM_FULL', pg_temp.mk('a', 16, '11:00', 1));
SELECT pg_temp.eq('AC3 weekly: past the end date', 'ok:R1', pg_temp.mk('a', 23, '11:00', 1));
SELECT pg_temp.eq('AC3 cancelled occurrence', 'ok:R2', pg_temp.mk('a', 6, '10:00', 2));
SELECT pg_temp.eq('AC3 not preventing / cancelled / staff block', 'ok:R1|ok:R1|ok:R1', pg_temp.mk('a', 5, '12:00') || '|' || pg_temp.mk('a', 5, '14:00') || '|' || pg_temp.mk('a', 5, '16:00'));
SELECT pg_temp.eq('AC3 past-midnight block, same evening', 'ROOMS_FULL', pg_temp.mk('a', 7, '22:00'));
SELECT pg_temp.clear();

-- ── AC4: public_create_visit obeys the same rule ──
CREATE FUNCTION pg_temp.visit(d int, t time) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  r := public.public_create_visit('zz833-a', '83300000-0000-0000-0000-0000000000a1', pg_temp.day(d), t,
         jsonb_build_array(jsonb_build_object('service_id', '83300000-0000-0000-0000-0000000f00a1'), jsonb_build_object('service_id', '83300000-0000-0000-0000-0000000f00a1')),
         '{"full_name": "ZZ833 guest", "email": "alice@zz833.test", "phone": "9800083301", "gender": "Female"}'::jsonb, NULL, NULL, gen_random_uuid());
  RETURN CASE WHEN (r->>'success')::boolean THEN 'ok' ELSE concat_ws(' row ', r->>'error_code', r->>'row_index') END;
END $$;
UPDATE organizations SET multi_service_bookings = true WHERE slug = 'zz833-a';
SELECT pg_temp.block('a', 0, '14:00', 60);
SELECT pg_temp.eq('AC4 visit: second service hits the block, nothing written', 'ROOMS_FULL row 1|0',
  pg_temp.visit(0, '13:00') || '|' || (SELECT count(*) FROM bookings WHERE branch_id::text LIKE '83300000%'));
SELECT pg_temp.eq('AC4 visit outside the block', 'ok', pg_temp.visit(0, '15:00'));
SELECT pg_temp.clear();

-- ── AC4: the customer's move ──
CREATE FUNCTION pg_temp.mv(d int, t time) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r jsonb; b record;
BEGIN
  SELECT * INTO b FROM bookings WHERE branch_id::text LIKE '83300000%' AND status IN ('Pending', 'Confirmed');
  r := public.marketplace_reschedule_booking('zz833-' || CASE WHEN b.branch_id::text LIKE '%a1' THEN 'a' ELSE 'b' END, b.booking_number, 'alice@zz833.test', gen_random_uuid(), pg_temp.day(d), t, NULL, b.final_amount, NULL, NULL);
  RETURN CASE WHEN (r->>'success')::boolean THEN 'ok' ELSE r->>'error_code' END;
END $$;
CREATE FUNCTION pg_temp.own() RETURNS void LANGUAGE sql AS $$ UPDATE bookings SET marketplace_owner_email = 'alice@zz833.test' WHERE branch_id::text LIKE '83300000%' $$;
SELECT pg_temp.eq('AC4 setup rooms on', 'ok:R1', pg_temp.mk('a', 0, '10:00', 0, 1));
SELECT pg_temp.own();
SELECT pg_temp.block('a', 1, '13:00', 60), pg_temp.block('a', 2, '13:00', 60, 1), pg_temp.block('a', 3, '13:00', 60, 2);
SELECT pg_temp.eq('AC4 move into a location block', 'TIME_GONE', pg_temp.mv(1, '13:30'));
SELECT pg_temp.eq('AC4 move while its own room is blocked', 'TIME_GONE', pg_temp.mv(2, '13:00'));
SELECT pg_temp.eq('AC4 move while only another room is blocked', 'ok', pg_temp.mv(3, '13:00'));
SELECT pg_temp.clear();
SELECT pg_temp.eq('AC4 setup couple in two rooms', 'ok:R1', pg_temp.mk('a', 0, '10:00', 1, 1, 2, 2));
SELECT pg_temp.own();
SELECT pg_temp.block('a', 2, '13:00', 60, 2);
SELECT pg_temp.eq('AC4 move while the second person''s room is blocked', 'TIME_GONE', pg_temp.mv(2, '13:00'));
SELECT pg_temp.clear();
SELECT pg_temp.eq('AC4 setup rooms off', 'ok:-', pg_temp.mk('b', 0, '10:00', 0, 3));
SELECT pg_temp.own();
SELECT pg_temp.block('b', 1, '13:00', 60);
SELECT pg_temp.eq('AC4 rooms-off move into a block', 'TIME_GONE', pg_temp.mv(1, '13:00'));
SELECT pg_temp.eq('AC4 rooms-off move to the block''s edge', 'ok', pg_temp.mv(1, '14:00'));
SELECT pg_temp.clear();

-- ── AC5: the desk can still book inside a block ──
SELECT pg_temp.block('a', 0, '13:00', 60), pg_temp.block('a', 0, '13:00', 60, 1);
INSERT INTO auth.users (id, email) VALUES ('83300000-0000-0000-0000-000000000101', 'zz833-mgr@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active) VALUES
  ('83300000-0000-0000-0000-000000000101', 'zz833-mgr@example.test', 'ZZ Manager', 'manager', '83300000-0000-0000-0000-0000000000a1', '83300000-0000-0000-0000-00000000000a', 'email', 'all', true);
INSERT INTO bookings (branch_id, room_id, service_id, customer_name, customer_phone, date, start_time, base_amount, discount_amount, created_by)
VALUES ('83300000-0000-0000-0000-0000000000a1', '83300000-0000-0000-0000-0000000e00a1', '83300000-0000-0000-0000-0000000f00a1', 'ZZ desk', '9800083302', pg_temp.day(0), '13:00', 1000, 0,
        '83300000-0000-0000-0000-000000000101');
SELECT pg_temp.eq('AC5 desk booking inside both blocks is saved', '1', (SELECT count(*) FROM bookings WHERE branch_id::text LIKE '83300000%')::text);

ROLLBACK;
\echo ZNLY-833: all passed
