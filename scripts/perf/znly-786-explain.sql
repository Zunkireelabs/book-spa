-- ZNLY-786 speed proof: the three reads a customer's reschedule uses, on largest-tenant-size data (one org, 3 branches, 36 staff, ~200k bookings over 2 years).
-- Scratch / CI database only. ONE transaction, ROLLS BACK (the bulk insert switches user triggers off for the load). Needs migration 521 applied.
-- Prints, for each read: (b) AFTER with nothing excluded, (c) AFTER with the visit excluded, then (a) BEFORE = migration 521's rollback applied inside the transaction (stage's functions).
-- Run: sed '/^BEGIN;$/d;/^COMMIT;$/d' supabase/rollback/521-reschedule-free-times.sql > "$RB"; psql "$PGURL" -v ON_ERROR_STOP=1 -v rb="$RB" -f scripts/perf/znly-786-explain.sql
\set ON_ERROR_STOP on
\timing off
BEGIN;
SET LOCAL client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ786 perf', true);
ALTER TABLE bookings DISABLE TRIGGER USER;
ALTER TABLE booking_therapists DISABLE TRIGGER USER;

INSERT INTO organizations (id, name, code, slug, settings, marketplace_booking_enabled, require_customer_phone, enforce_staff_availability)
VALUES ('78600000-0000-0000-0000-0000000000f0', 'ZZ786 perf', 'ZZ786P', 'zz786-perf', '{}', true, false, false);
INSERT INTO branches (id, name, org_id, is_active, open_time, close_time, advance_booking_days)
SELECT ('78600000-0000-0000-0000-00000000f0' || b)::uuid, 'ZZ786 perf ' || b, '78600000-0000-0000-0000-0000000000f0', true, '08:00', '21:00', 365 FROM generate_series(10, 12) b;
INSERT INTO rooms (id, branch_id, name, capacity, is_active)
SELECT gen_random_uuid(), ('78600000-0000-0000-0000-00000000f0' || b)::uuid, 'room ' || r, 1, true FROM generate_series(10, 12) b, generate_series(1, 6) r;
INSERT INTO services (id, name, duration_minutes, price_npr, org_id) VALUES ('78600000-0000-0000-0000-0000000f00f0', 'ZZ786 perf svc', 60, 1000, '78600000-0000-0000-0000-0000000000f0');
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff, show_online)
SELECT ('78600000-0000-0000-0000-0000000000' || lpad(t::text, 2, '0'))::uuid, ('78600000-0000-0000-0000-00000000f0' || (10 + t / 12))::uuid, 'P' || t, 'Female',
       '78600000-0000-0000-0000-0000000000f0', true, true, true FROM generate_series(0, 35) t;

-- ~200k bookings: staff t, day offset d (-365 .. +364), hour h (9 .. 19), kept for ~70 % of the combinations; the branch is the staff member's
INSERT INTO bookings (id, booking_number, branch_id, room_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime,
                      status, base_amount, final_amount, service_name_snapshot, service_duration_snapshot, service_price_snapshot, booking_source, marketplace_owner_email)
SELECT gen_random_uuid(), 'PERF' || row_number() OVER (), x.br, (SELECT id FROM rooms WHERE branch_id = x.br LIMIT 1), '78600000-0000-0000-0000-0000000f00f0', x.tid,
       'perf guest', '98' || lpad((abs(hashtext(x.tid::text || x.d || x.h)) % 100000000)::text, 8, '0'), x.dt, make_time(x.h, 0, 0), make_time(x.h + 1, 0, 0),
       (x.dt + make_time(x.h, 0, 0)) AT TIME ZONE 'Asia/Kathmandu', (x.dt + make_time(x.h + 1, 0, 0)) AT TIME ZONE 'Asia/Kathmandu',
       'Confirmed', 1000, 1000, 'ZZ786 perf svc', 60, 1000, 'marketplace', 'perf' || (abs(hashtext(x.tid::text || x.d || x.h)) % 5000) || '@example.test'
FROM (SELECT t.id AS tid, t.branch_id AS br, d, h, ((now() AT TIME ZONE 'Asia/Kathmandu')::date + d) AS dt
        FROM therapists t, generate_series(-365, 364) d, generate_series(9, 19) h
       WHERE t.org_id = '78600000-0000-0000-0000-0000000000f0' AND abs(hashtext(t.id::text || d || h)) % 100 < 70) x;
INSERT INTO booking_therapists (booking_id, therapist_id, start_time, end_time)
SELECT b.id, b.therapist_id, b.start_time, b.end_time FROM bookings b WHERE b.branch_id IN (SELECT id FROM branches WHERE org_id = '78600000-0000-0000-0000-0000000000f0');
ANALYZE bookings; ANALYZE booking_therapists; ANALYZE therapists;
SELECT 'bookings of the perf org: ' || count(*) FROM bookings WHERE service_id = '78600000-0000-0000-0000-0000000f00f0';

-- the moving visit: one booking of the peak branch, 5 days ahead
CREATE TEMP TABLE pv AS
SELECT b.id AS bid, b.booking_number AS num, b.marketplace_owner_email AS email, b.branch_id AS br, b.date AS d
FROM bookings b WHERE b.service_id = '78600000-0000-0000-0000-0000000f00f0' AND b.date = (now() AT TIME ZONE 'Asia/Kathmandu')::date + 5 AND b.start_time = '10:00' LIMIT 1;
SELECT 'visit: ' || bid || ' ' || num || ' ' || email || ' ' || br FROM pv;
GRANT SELECT ON pv TO PUBLIC;



\echo '########## PHASE: AFTER (migration 521 applied) ##########'
LOAD 'auto_explain';
SET auto_explain.log_min_duration = 0; SET auto_explain.log_analyze = on; SET auto_explain.log_buffers = on; SET auto_explain.log_nested_statements = off; SET auto_explain.log_format = text;

\echo '--- R1 therapist range read, 14 days'
\echo '(b1) the public read'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT count(*) FROM public.public_check_therapist_bookings_range('zz786-perf', (SELECT br FROM pv), (now() AT TIME ZONE 'Asia/Kathmandu')::date, (now() AT TIME ZONE 'Asia/Kathmandu')::date + 13);
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT count(*) FROM public.public_check_therapist_bookings_range('zz786-perf', (SELECT br FROM pv), (now() AT TIME ZONE 'Asia/Kathmandu')::date, (now() AT TIME ZONE 'Asia/Kathmandu')::date + 13);
\echo '(c1) the wrapper, visit excluded'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT count(*) FROM public.marketplace_reschedule_busy_times('zz786-perf', (SELECT num FROM pv), (SELECT email FROM pv), (SELECT br FROM pv), (now() AT TIME ZONE 'Asia/Kathmandu')::date, (now() AT TIME ZONE 'Asia/Kathmandu')::date + 13);
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT count(*) FROM public.marketplace_reschedule_busy_times('zz786-perf', (SELECT num FROM pv), (SELECT email FROM pv), (SELECT br FROM pv), (now() AT TIME ZONE 'Asia/Kathmandu')::date, (now() AT TIME ZONE 'Asia/Kathmandu')::date + 13);

\echo '--- R2 branch / room read, 30 days (enforce_staff_availability off, then on with a service + duration: the no_staff set)'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT count(*) FROM public.public_check_branch_bookings_range((SELECT br FROM pv), (now() AT TIME ZONE 'Asia/Kathmandu')::date, (now() AT TIME ZONE 'Asia/Kathmandu')::date + 29);
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT count(*) FROM public.public_check_branch_bookings_range((SELECT br FROM pv), (now() AT TIME ZONE 'Asia/Kathmandu')::date, (now() AT TIME ZONE 'Asia/Kathmandu')::date + 29);
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT count(*) FROM public.marketplace_reschedule_branch_busy('zz786-perf', (SELECT num FROM pv), (SELECT email FROM pv), (SELECT br FROM pv), (now() AT TIME ZONE 'Asia/Kathmandu')::date, (now() AT TIME ZONE 'Asia/Kathmandu')::date + 29);
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT count(*) FROM public.marketplace_reschedule_branch_busy('zz786-perf', (SELECT num FROM pv), (SELECT email FROM pv), (SELECT br FROM pv), (now() AT TIME ZONE 'Asia/Kathmandu')::date, (now() AT TIME ZONE 'Asia/Kathmandu')::date + 29);
UPDATE organizations SET enforce_staff_availability = true WHERE slug = 'zz786-perf';
\echo '(enforce on, service + 60 min)'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT count(*) FROM public.public_check_branch_bookings_range((SELECT br FROM pv), (now() AT TIME ZONE 'Asia/Kathmandu')::date, (now() AT TIME ZONE 'Asia/Kathmandu')::date + 29, '78600000-0000-0000-0000-0000000f00f0', 60);
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT count(*) FROM public.public_check_branch_bookings_range((SELECT br FROM pv), (now() AT TIME ZONE 'Asia/Kathmandu')::date, (now() AT TIME ZONE 'Asia/Kathmandu')::date + 29, '78600000-0000-0000-0000-0000000f00f0', 60);
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT count(*) FROM public.marketplace_reschedule_branch_busy('zz786-perf', (SELECT num FROM pv), (SELECT email FROM pv), (SELECT br FROM pv), (now() AT TIME ZONE 'Asia/Kathmandu')::date, (now() AT TIME ZONE 'Asia/Kathmandu')::date + 29, '78600000-0000-0000-0000-0000000f00f0', 60);
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT count(*) FROM public.marketplace_reschedule_branch_busy('zz786-perf', (SELECT num FROM pv), (SELECT email FROM pv), (SELECT br FROM pv), (now() AT TIME ZONE 'Asia/Kathmandu')::date, (now() AT TIME ZONE 'Asia/Kathmandu')::date + 29, '78600000-0000-0000-0000-0000000f00f0', 60);
UPDATE organizations SET enforce_staff_availability = false WHERE slug = 'zz786-perf';

\echo '--- R3 the Any day read, one day, one 60-min service'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT public.public_get_open_any_times('zz786-perf', (SELECT br FROM pv), (SELECT d FROM pv), '[{"service_id": "78600000-0000-0000-0000-0000000f00f0"}]');
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT public.public_get_open_any_times('zz786-perf', (SELECT br FROM pv), (SELECT d FROM pv), '[{"service_id": "78600000-0000-0000-0000-0000000f00f0"}]');
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT public.marketplace_reschedule_open_times('zz786-perf', (SELECT num FROM pv), (SELECT email FROM pv), (SELECT br FROM pv), (SELECT d FROM pv), '[{"service_id": "78600000-0000-0000-0000-0000000f00f0"}]');
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT public.marketplace_reschedule_open_times('zz786-perf', (SELECT num FROM pv), (SELECT email FROM pv), (SELECT br FROM pv), (SELECT d FROM pv), '[{"service_id": "78600000-0000-0000-0000-0000000f00f0"}]');

\echo '--- R4 the busy day (the Any search input), one day'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT public._online_busy_day('zz786-perf', (SELECT br FROM pv), (SELECT d FROM pv));
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT public._online_busy_day('zz786-perf', (SELECT br FROM pv), (SELECT d FROM pv));
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT public._online_busy_day('zz786-perf', (SELECT br FROM pv), (SELECT d FROM pv), NULL);
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT public._online_busy_day('zz786-perf', (SELECT br FROM pv), (SELECT d FROM pv), (SELECT bid FROM pv));
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT public._online_busy_day('zz786-perf', (SELECT br FROM pv), (SELECT d FROM pv), (SELECT bid FROM pv));

\echo '--- the wrapper resolver alone (ownership lookup by booking number)'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT public._marketplace_visit_key('zz786-perf', (SELECT num FROM pv), (SELECT email FROM pv));
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT public._marketplace_visit_key('zz786-perf', (SELECT num FROM pv), (SELECT email FROM pv));

\echo '########## PHASE: BEFORE (migration 521 rolled back inside this transaction = stage) ##########'
\i :rb
\echo '--- R1 (a1) therapist range read, 14 days'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT count(*) FROM public.public_check_therapist_bookings_range('zz786-perf', (SELECT br FROM pv), (now() AT TIME ZONE 'Asia/Kathmandu')::date, (now() AT TIME ZONE 'Asia/Kathmandu')::date + 13);
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT count(*) FROM public.public_check_therapist_bookings_range('zz786-perf', (SELECT br FROM pv), (now() AT TIME ZONE 'Asia/Kathmandu')::date, (now() AT TIME ZONE 'Asia/Kathmandu')::date + 13);
\echo '--- R2 (a2) branch / room read, 30 days'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT count(*) FROM public.public_check_branch_bookings_range((SELECT br FROM pv), (now() AT TIME ZONE 'Asia/Kathmandu')::date, (now() AT TIME ZONE 'Asia/Kathmandu')::date + 29);
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT count(*) FROM public.public_check_branch_bookings_range((SELECT br FROM pv), (now() AT TIME ZONE 'Asia/Kathmandu')::date, (now() AT TIME ZONE 'Asia/Kathmandu')::date + 29);
UPDATE organizations SET enforce_staff_availability = true WHERE slug = 'zz786-perf';
\echo '(enforce on, service + 60 min)'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT count(*) FROM public.public_check_branch_bookings_range((SELECT br FROM pv), (now() AT TIME ZONE 'Asia/Kathmandu')::date, (now() AT TIME ZONE 'Asia/Kathmandu')::date + 29, '78600000-0000-0000-0000-0000000f00f0', 60);
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT count(*) FROM public.public_check_branch_bookings_range((SELECT br FROM pv), (now() AT TIME ZONE 'Asia/Kathmandu')::date, (now() AT TIME ZONE 'Asia/Kathmandu')::date + 29, '78600000-0000-0000-0000-0000000f00f0', 60);
UPDATE organizations SET enforce_staff_availability = false WHERE slug = 'zz786-perf';
\echo '--- R3 (a3) the Any day read, one day'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT public.public_get_open_any_times('zz786-perf', (SELECT br FROM pv), (SELECT d FROM pv), '[{"service_id": "78600000-0000-0000-0000-0000000f00f0"}]');
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT public.public_get_open_any_times('zz786-perf', (SELECT br FROM pv), (SELECT d FROM pv), '[{"service_id": "78600000-0000-0000-0000-0000000f00f0"}]');
\echo '--- R4 (a4) the busy day'
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT public._online_busy_day('zz786-perf', (SELECT br FROM pv), (SELECT d FROM pv));
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) SELECT public._online_busy_day('zz786-perf', (SELECT br FROM pv), (SELECT d FROM pv));

ROLLBACK;
