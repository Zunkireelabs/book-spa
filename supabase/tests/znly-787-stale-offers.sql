-- ZNLY-787 (migration 523): a stored FLAT combo offer that is not an offer today (value >= the combo's lowest price) is switched off; nothing else changes.
-- Runs migration 523 itself (twice) with \i, so it COMMITS: scratch / CI database only (run-db-tests.sh gives every test its own throwaway copy).
-- Mutation check: psql -v mig=<path to a deliberately wrong copy of the migration> -f this file: it must fail.
\set ON_ERROR_STOP on
\if :{?mig}
\else
  \set mig supabase/migration-523-combo-stale-flat-offers.sql
\endif
SET client_min_messages = warning;
SELECT set_config('zenly.change_reason', 'ZZ787b test fixture', false);

INSERT INTO organizations (id, name, code, slug, settings, marketplace_booking_enabled, require_customer_phone) VALUES
  ('78710000-0000-0000-0000-00000000000a', 'ZZ787b A', 'ZZ787BA', 'zz787b-a', '{}', true, false);
INSERT INTO branches (id, name, org_id, is_active, phone, open_time, close_time) VALUES
  ('78710000-0000-0000-0000-0000000000a1', 'ZZ787b A1', '78710000-0000-0000-0000-00000000000a', true, '015550788', '06:00', '23:00');
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES
  ('78710000-0000-0000-0000-0000000e00a1', '78710000-0000-0000-0000-0000000000a1', 'ZZ787b Room', 20, true);
INSERT INTO auth.users (id, email) VALUES ('78710000-0000-0000-0000-000000000102', 'zz787b-mgr@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility) VALUES
  ('78710000-0000-0000-0000-000000000102', 'zz787b-mgr@example.test', 'ZZ Manager', 'manager', '78710000-0000-0000-0000-0000000000a1', '78710000-0000-0000-0000-00000000000a', 'email', 'all');
INSERT INTO user_branches (user_id, branch_id) VALUES ('78710000-0000-0000-0000-000000000102', '78710000-0000-0000-0000-0000000000a1');

-- steps: two fixed steps of 1000 (sum 2000), and a tiered step (standard 1000, one tier price 700: lowest 700 / highest 1000)
INSERT INTO services (id, org_id, name, duration_minutes, price_npr, price_type) VALUES
  ('78710000-0000-0000-0000-0000000f0001', '78710000-0000-0000-0000-00000000000a', 'ZZ787b step a', 30, 1000, 'fixed'),
  ('78710000-0000-0000-0000-0000000f0002', '78710000-0000-0000-0000-00000000000a', 'ZZ787b step b', 30, 1000, 'fixed'),
  ('78710000-0000-0000-0000-0000000f0003', '78710000-0000-0000-0000-00000000000a', 'ZZ787b step tiered', 30, 1000, 'tiered'),
  ('78710000-0000-0000-0000-0000000f0004', '78710000-0000-0000-0000-00000000000a', 'ZZ787b step cheap', 30, 5, 'fixed'),
  ('78710000-0000-0000-0000-0000000f0005', '78710000-0000-0000-0000-00000000000a', 'ZZ787b step no price yet', 30, 0, 'no_default');
INSERT INTO price_tiers (id, org_id, name) VALUES ('78710000-0000-0000-0000-0000000a0001', '78710000-0000-0000-0000-00000000000a', 'ZZ787b tier');
INSERT INTO service_tier_prices (service_id, price_tier_id, price_npr) VALUES ('78710000-0000-0000-0000-0000000f0003', '78710000-0000-0000-0000-0000000a0001', 700);

-- combos: (id suffix, name, steps, offer_enabled, offer_type, offer_value, combo_price_override)
CREATE TEMP TABLE cb (k text PRIMARY KEY, id uuid, steps uuid[], en boolean, ty text, val numeric, ovr numeric, want_en boolean);
INSERT INTO cb VALUES
  ('gt',     '78710000-0000-0000-0000-0000000c0001', ARRAY['78710000-0000-0000-0000-0000000f0001','78710000-0000-0000-0000-0000000f0002']::uuid[], true,  'fixed',   3000, NULL, false), -- flat above the sum 2000
  ('eq',     '78710000-0000-0000-0000-0000000c0002', ARRAY['78710000-0000-0000-0000-0000000f0001','78710000-0000-0000-0000-0000000f0002']::uuid[], true,  'fixed',   2000, NULL, false), -- flat = the sum
  ('lt',     '78710000-0000-0000-0000-0000000c0003', ARRAY['78710000-0000-0000-0000-0000000f0001','78710000-0000-0000-0000-0000000f0002']::uuid[], true,  'fixed',   1500, NULL, true),  -- a real offer
  ('pct',    '78710000-0000-0000-0000-0000000c0004', ARRAY['78710000-0000-0000-0000-0000000f0001','78710000-0000-0000-0000-0000000f0002']::uuid[], true,  'percent', 10,   NULL, true),  -- percent: never touched
  ('tier',   '78710000-0000-0000-0000-0000000c0005', ARRAY['78710000-0000-0000-0000-0000000f0001','78710000-0000-0000-0000-0000000f0003']::uuid[], true,  'fixed',   1750, NULL, false), -- tiered: min 1700, max 2000; 1750 is between them but not below the lowest
  ('tier_lt','78710000-0000-0000-0000-0000000c0006', ARRAY['78710000-0000-0000-0000-0000000f0001','78710000-0000-0000-0000-0000000f0003']::uuid[], true,  'fixed',   1600, NULL, true),  -- tiered, below the lowest 1700: an offer
  ('ovr_hi', '78710000-0000-0000-0000-0000000c0007', ARRAY['78710000-0000-0000-0000-0000000f0001','78710000-0000-0000-0000-0000000f0002']::uuid[], true,  'fixed',   6000, 5000, false), -- override 5000: flat above it
  ('ovr_lt', '78710000-0000-0000-0000-0000000c0008', ARRAY['78710000-0000-0000-0000-0000000f0001','78710000-0000-0000-0000-0000000f0002']::uuid[], true,  'fixed',   4000, 5000, true),  -- override 5000: flat below it (above the sum 2000, still an offer)
  ('off',    '78710000-0000-0000-0000-0000000c0009', ARRAY['78710000-0000-0000-0000-0000000f0001','78710000-0000-0000-0000-0000000f0002']::uuid[], false, 'fixed',   3000, NULL, false), -- already off: stays off
  ('pct_small','78710000-0000-0000-0000-0000000c000b', ARRAY['78710000-0000-0000-0000-0000000f0004']::uuid[],                                      true,  'percent', 10,   NULL, true),  -- percent 10 is >= the lowest price 5: a percent is not a price, never touched
  ('unpriced','78710000-0000-0000-0000-0000000c000c', ARRAY['78710000-0000-0000-0000-0000000f0001','78710000-0000-0000-0000-0000000f0005']::uuid[], true,  'fixed',   1500, NULL, true),  -- one step has no price yet: the lowest sum 1000 only counts the priced step, so 1500 is NOT known to be stale
  ('none',   '78710000-0000-0000-0000-0000000c000a', ARRAY[]::uuid[],                                                                             true,  'fixed',   3000, NULL, true);  -- no steps: no lowest price, left alone
INSERT INTO services (id, org_id, name, duration_minutes, price_npr, is_combo, offer_enabled, offer_type, offer_value, combo_price_override)
  SELECT id, '78710000-0000-0000-0000-00000000000a', 'ZZ787b combo ' || k, 60, 100, true, en, ty, val, ovr FROM cb;
INSERT INTO combo_package_components (combo_service_id, service_id, display_order)
  SELECT cb.id, s, o - 1 FROM cb, unnest(cb.steps) WITH ORDINALITY AS u(s, o);
-- a single service with a flat offer far above its price: not a combo, never touched
INSERT INTO services (id, org_id, name, duration_minutes, price_npr, is_combo, offer_enabled, offer_type, offer_value) VALUES
  ('78710000-0000-0000-0000-0000000f0009', '78710000-0000-0000-0000-00000000000a', 'ZZ787b single with fixed offer', 30, 1000, false, true, 'fixed', 5000);

-- one real combo booking (with lines), so "no booking / line row changes" is checked on something
SELECT set_config('request.jwt.claims', json_build_object('sub', '78710000-0000-0000-0000-000000000102', 'role', 'authenticated')::text, false);
INSERT INTO bookings (id, branch_id, room_id, service_id, customer_name, customer_phone, date, start_time, base_amount, discount_amount, created_by, combo_items_request)
SELECT '78710000-0000-0000-0000-0000000b0001', '78710000-0000-0000-0000-0000000000a1', '78710000-0000-0000-0000-0000000e00a1', id, 'ZZ787b guest', '9800078801',
       (now() AT TIME ZONE 'Asia/Kathmandu')::date + 5, '10:00', 100, 0, '78710000-0000-0000-0000-000000000102',
       jsonb_build_array(
         jsonb_build_object('component_id', NULL, 'service_id', '78710000-0000-0000-0000-0000000f0001', 'therapist_id', NULL, 'room_id', NULL, 'display_order', 0,
                            'date', ((now() AT TIME ZONE 'Asia/Kathmandu')::date + 5)::text, 'start_time', '10:00'),
         jsonb_build_object('component_id', NULL, 'service_id', '78710000-0000-0000-0000-0000000f0002', 'therapist_id', NULL, 'room_id', NULL, 'display_order', 1,
                            'date', ((now() AT TIME ZONE 'Asia/Kathmandu')::date + 5)::text, 'start_time', '10:30'))
  FROM cb WHERE k = 'lt';

CREATE FUNCTION pg_temp.eq(label text, want text, got text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF want IS DISTINCT FROM got THEN RAISE EXCEPTION 'FAIL %: want %, got %', label, COALESCE(want, 'NULL'), COALESCE(got, 'NULL'); END IF; END $$;
-- everything that must not move: every booking and line (counts + money), the services' other columns, the offers of the combos that stay
CREATE FUNCTION pg_temp.snap() RETURNS text LANGUAGE sql AS $$
  SELECT (SELECT count(*) || '/' || COALESCE(sum(base_amount), 0) || '/' || COALESCE(sum(discount_amount), 0) || '/' || COALESCE(sum(final_amount), 0) FROM bookings) || ' ' ||
         (SELECT count(*) || '/' || COALESCE(sum(base_share_amount), 0) || '/' || COALESCE(sum(offer_percent), 0) || '/' || COALESCE(sum(offer_flat), 0) || '/' || COALESCE(sum(fixed_total), 0) FROM booking_combo_items) || ' ' ||
         (SELECT md5(string_agg(s.id || ':' || s.offer_type || ':' || COALESCE(s.offer_value::text, '') || ':' || COALESCE(s.combo_price_override::text, '') || ':' || s.price_npr, ',' ORDER BY s.id)) FROM services s WHERE s.offer_type IS NOT NULL) $$;
CREATE TEMP TABLE before AS SELECT pg_temp.snap() AS s;
CREATE TEMP TABLE en_before AS SELECT id, offer_enabled FROM services;

SELECT pg_temp.eq('S0 the fixture starts as designed: 4 stale flat offers with every step priced, +1 (unpriced) that min_total alone would call stale', '4 5',
  (SELECT (count(*) FILTER (WHERE cs.missing_steps = 0)) || ' ' || count(*) FROM cb, LATERAL combo_price_summary(ARRAY[cb.id]) cs WHERE cb.en AND cb.ty = 'fixed' AND cb.val >= cs.min_total));
SELECT pg_temp.eq('S0 a booking with 2 lines exists', '1 2', (SELECT count(*) || ' ' || (SELECT count(*) FROM booking_combo_items WHERE booking_id = '78710000-0000-0000-0000-0000000b0001') FROM bookings WHERE id = '78710000-0000-0000-0000-0000000b0001'));

-- ── run 1 ──
\i :mig
SELECT pg_temp.eq('R1 exactly the stale flat offers are off (gt, eq, tier, ovr_hi)', 'eq,gt,ovr_hi,tier',
  (SELECT string_agg(cb.k, ',' ORDER BY cb.k) FROM cb JOIN services s ON s.id = cb.id WHERE cb.en AND NOT s.offer_enabled));
SELECT pg_temp.eq('R2 every combo ends as expected (a real flat offer, a percent offer, tiered below the lowest, override above the flat, off, no steps)', '',
  (SELECT COALESCE(string_agg(cb.k || ' want ' || cb.want_en || ' got ' || s.offer_enabled, ', '), '') FROM cb JOIN services s ON s.id = cb.id WHERE s.offer_enabled IS DISTINCT FROM cb.want_en));
SELECT pg_temp.eq('R3 the stale ones keep offer_type / offer_value (reversible)', 'eq fixed 2000 / gt fixed 3000 / ovr_hi fixed 6000 / tier fixed 1750',
  (SELECT string_agg(cb.k || ' ' || s.offer_type || ' ' || s.offer_value::bigint, ' / ' ORDER BY cb.k) FROM cb JOIN services s ON s.id = cb.id WHERE cb.k IN ('gt', 'eq', 'tier', 'ovr_hi')));
SELECT pg_temp.eq('R4 only services of those four combos changed (no single service, percent offer, real flat offer, or other row)', '4',
  (SELECT count(*)::text FROM services s JOIN en_before e ON e.id = s.id WHERE s.offer_enabled IS DISTINCT FROM e.offer_enabled));
SELECT pg_temp.eq('R5 the single service with a flat offer is untouched', 'true', (SELECT offer_enabled::text FROM services WHERE id = '78710000-0000-0000-0000-0000000f0009'));
SELECT pg_temp.eq('R6 no booking, line, price or offer value moved (counts + sums)', (SELECT s FROM before), pg_temp.snap());

-- ── run 2: idempotent ──
CREATE TEMP TABLE en_run1 AS SELECT id, offer_enabled FROM services;
\i :mig
SELECT pg_temp.eq('I1 a second run changes no service', '0', (SELECT count(*)::text FROM services s JOIN en_run1 e ON e.id = s.id WHERE s.offer_enabled IS DISTINCT FROM e.offer_enabled));
SELECT pg_temp.eq('I2 a second run changes no booking or line', (SELECT s FROM before), pg_temp.snap());
SELECT pg_temp.eq('I3 the ledger has 523 once', '1', (SELECT count(*)::text FROM schema_migrations WHERE version = '523'));

SELECT 'FAILS: 0';
