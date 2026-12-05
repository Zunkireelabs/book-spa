-- ZNLY-495 step 6 fixtures for the staff profile tests (LOCAL DB only). Pay inputs for the Nuad seed tenant (Smoke Branch + QC Nuad Second), December 2026:
-- salary + service / referral / product commission, a refund after a finalized November run, a permanent transfer on Dec 3 (Bikash worked at two branches), a lent
-- booking. Everything is tagged ('BK-ZZ-SP-%' bookings, notes 'zz-sp', fixed payroll ids) so znly-495-staff-profile-fixtures-teardown.sql removes exactly this.
-- The SQL test \ir's it inside its transaction (rolls back); the golden script runs it with psql, then the teardown.
SET session_replication_role = replica;
CREATE TEMP TABLE zz_fx AS SELECT 'b0000000-0000-0000-0000-000000000001'::uuid AS smoke, 'f495ef5b-b8a7-470c-b81a-e022c7b27ead'::uuid AS second,
  'd0000000-0000-0000-0000-000000000001'::uuid AS asha, 'd0000000-0000-0000-0000-000000000002'::uuid AS bikash, 'd0000000-0000-0000-0000-000000000003'::uuid AS chandra,
  'a0000000-0000-0000-0000-0000000000a1'::uuid AS admin_user;

INSERT INTO public.staff_compensation (therapist_id, monthly_salary, commission_rate, product_commission_rate)
SELECT asha, 50000, 10, 5 FROM zz_fx UNION ALL SELECT bikash, 40000, 8, 4 FROM zz_fx;

CREATE TEMP TABLE zz_tpl AS SELECT * FROM public.bookings WHERE branch_id = (SELECT smoke FROM zz_fx) AND status = 'Completed' AND payment_status = 'paid' LIMIT 1;
CREATE TEMP TABLE zz_bk AS SELECT t.*, v.n AS zz_n, v.who, v.br, v.d, v.amt, v.rb, v.rt, v.rv FROM zz_tpl t, (VALUES
  (1, 'asha',    'smoke',  '2026-12-01'::date, 1000, NULL, NULL, NULL::numeric),
  (2, 'asha',    'smoke',  '2026-12-02', 2000, NULL, NULL, NULL),
  (3, 'asha',    'second', '2026-12-04', 3000, NULL, NULL, NULL),            -- lent: done at the other branch, Asha's home is Smoke
  (4, 'chandra', 'smoke',  '2026-12-02', 4000, '  ASHA smoke ', 'percentage', 10),  -- referral to Asha by name (spaces + case)
  (5, 'chandra', 'smoke',  '2026-12-03', 5000, 'Asha Smoke', 'amount', 150),
  (6, 'bikash',  'smoke',  '2026-12-01', 1500, NULL, NULL, NULL),            -- before the Dec 3 transfer: home Smoke
  (7, 'bikash',  'smoke',  '2026-12-02', 2500, NULL, NULL, NULL),
  (8, 'bikash',  'second', '2026-12-04', 3500, NULL, NULL, NULL),            -- after: home Second
  (9, 'bikash',  'second', '2026-12-05', 4500, 'Asha Smoke', 'percentage', 5),
  (10,'asha',    'smoke',  '2026-11-30', 999, NULL, NULL, NULL),             -- Nepal month edge: November, not December
  (11,'asha',    'smoke',  '2026-12-06', 777, NULL, NULL, NULL)
) v(n, who, br, d, amt, rb, rt, rv);
UPDATE zz_bk SET id = gen_random_uuid(), booking_number = 'BK-ZZ-SP-' || zz_n, status = 'Completed', payment_status = 'paid', is_locked = false, discount_status = 'none',
  therapist_id = CASE who WHEN 'asha' THEN (SELECT asha FROM zz_fx) WHEN 'bikash' THEN (SELECT bikash FROM zz_fx) ELSE (SELECT chandra FROM zz_fx) END,
  branch_id = CASE br WHEN 'smoke' THEN (SELECT smoke FROM zz_fx) ELSE (SELECT second FROM zz_fx) END,
  date = d, start_time = '03:00', end_time = '03:30', start_datetime = ((d || ' 03:00')::timestamp AT TIME ZONE 'Asia/Kathmandu'), end_datetime = ((d || ' 03:30')::timestamp AT TIME ZONE 'Asia/Kathmandu'),
  base_amount = amt, discount_amount = 0, final_amount = amt, referred_by = rb, referral_commission_type = rt, referral_commission_value = rv, room_id = NULL, booking_group_id = NULL, visit_id = NULL;
ALTER TABLE zz_bk DROP COLUMN zz_n, DROP COLUMN who, DROP COLUMN br, DROP COLUMN d, DROP COLUMN amt, DROP COLUMN rb, DROP COLUMN rt, DROP COLUMN rv;
INSERT INTO public.bookings SELECT * FROM zz_bk;

-- Bikash moves permanently Smoke -> Second effective Dec 3 (applied), as the transfer job would leave it
INSERT INTO public.staff_transfers (id, therapist_id, org_id, from_branch_id, to_branch_id, transferred_by, transferred_at, note, effective_date, applied, start_time, is_permanent, is_return_leg, reverted)
SELECT '99999999-0000-4000-8000-0000000000a1', bikash, '00000000-0000-0000-0000-000000000001', smoke, second, admin_user, '2026-12-01 09:00+05:45', 'zz-sp', '2026-12-03', true, NULL, true, false, false FROM zz_fx;
UPDATE public.therapists SET branch_id = (SELECT second FROM zz_fx) WHERE id = (SELECT bikash FROM zz_fx);

-- Product sales: earned, refunded inside December, and a November sale refunded in December AFTER November's run was finalized (a deduction)
CREATE TEMP TABLE zz_ps_tpl AS SELECT * FROM public.product_sales WHERE branch_id = (SELECT smoke FROM zz_fx) LIMIT 1;
CREATE TEMP TABLE zz_ps AS SELECT t.*, v.n AS zz_n, v.created, v.refunded, v.amt AS zz_amt, v.who AS zz_who FROM zz_ps_tpl t, (VALUES
  (1, '2026-12-02 11:00+05:45'::timestamptz, NULL::timestamptz, 500, 'asha'),
  (2, '2026-12-03 11:00+05:45', '2026-12-04 11:00+05:45', 300, 'asha'),
  (3, '2026-11-20 11:00+05:45', '2026-12-02 11:00+05:45', 400, 'asha'),
  (4, '2026-12-01 11:00+05:45', NULL, 600, 'bikash'),
  (5, '2026-12-04 11:00+05:45', NULL, 700, 'bikash')
) v(n, created, refunded, amt, who);
UPDATE zz_ps SET id = gen_random_uuid(), created_at = created, refunded_at = refunded, total_amount = zz_amt, unit_price_npr = zz_amt, quantity = 1, notes = 'zz-sp', booking_id = NULL,
  refunded_by = CASE WHEN refunded IS NULL THEN NULL ELSE (SELECT admin_user FROM zz_fx) END,
  sold_by_therapist_id = CASE zz_who WHEN 'asha' THEN (SELECT asha FROM zz_fx) ELSE (SELECT bikash FROM zz_fx) END,
  branch_id = CASE zz_n WHEN 5 THEN (SELECT second FROM zz_fx) ELSE (SELECT smoke FROM zz_fx) END;
ALTER TABLE zz_ps DROP COLUMN zz_n, DROP COLUMN created, DROP COLUMN refunded, DROP COLUMN zz_amt, DROP COLUMN zz_who;
INSERT INTO public.product_sales SELECT * FROM zz_ps;

-- A finalized November run at Smoke (+ Asha's item) so the Nov sale's refund counts as a December deduction, and "last pay run" has something to show
INSERT INTO public.payroll_runs (id, branch_id, period_month, status, total_net, generated_by, generated_at, finalized_by, finalized_at)
SELECT '99999999-0000-4000-8000-0000000000b1', smoke, '2026-11-01', 'finalized', 61000, admin_user, '2026-11-30 10:00+05:45', admin_user, '2026-11-30 12:00+05:45' FROM zz_fx;
INSERT INTO public.payroll_items (id, payroll_run_id, therapist_id, therapist_name, days_in_month, net_pay)
SELECT '99999999-0000-4000-8000-0000000000c1', '99999999-0000-4000-8000-0000000000b1', asha, 'Asha Smoke', 30, 61000 FROM zz_fx;
SET session_replication_role = origin;
