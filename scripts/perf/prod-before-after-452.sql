-- ZNLY-452 / ZNLY-412 step A: prod BEFORE / AFTER numbers. READ ONLY, run one block at a time (or all) with
--   supabase db query --linked -f scripts/perf/prod-before-after-452.sql   (from a prod-linked scratch folder, not the repo)
-- Every block: begin read only ... rollback. EXPLAIN returns only the plan (timings, buffers), no rows, so no names/phones/amounts.
-- Org and admin are picked by org slug + role, never by id or name. Run the same file BEFORE (mig 443 not applied) and AFTER.
-- Record: Execution Time and 'Buffers: shared hit/read' of the top node, 3 runs each, median. Add the date and BEFORE/AFTER label.

-- 1. therapist_shifts_for_range, 4 days, 1 branch
begin read only;
select set_config('request.jwt.claims', json_build_object('sub',
  (select u.id from public.users u where u.org_id = (select id from public.organizations where slug = 'nuad-thai-spa') and u.role = 'admin' order by u.created_at limit 1),
  'role', 'authenticated')::text, true);
set local role authenticated;
explain (analyze, buffers) select * from public.therapist_shifts_for_range((select b.id from public.branches b where b.org_id = (select id from public.organizations where slug = 'nuad-thai-spa') order by b.created_at limit 1), (now() at time zone 'Asia/Kathmandu')::date, (now() at time zone 'Asia/Kathmandu')::date + 3);
rollback;

-- 2. therapist_shifts_for_range, 30 days, 1 branch
begin read only;
select set_config('request.jwt.claims', json_build_object('sub',
  (select u.id from public.users u where u.org_id = (select id from public.organizations where slug = 'nuad-thai-spa') and u.role = 'admin' order by u.created_at limit 1),
  'role', 'authenticated')::text, true);
set local role authenticated;
explain (analyze, buffers) select * from public.therapist_shifts_for_range((select b.id from public.branches b where b.org_id = (select id from public.organizations where slug = 'nuad-thai-spa') order by b.created_at limit 1), (now() at time zone 'Asia/Kathmandu')::date, (now() at time zone 'Asia/Kathmandu')::date + 29);
rollback;

-- 3. get_dashboard, 1 branch
begin read only;
select set_config('request.jwt.claims', json_build_object('sub',
  (select u.id from public.users u where u.org_id = (select id from public.organizations where slug = 'nuad-thai-spa') and u.role = 'admin' order by u.created_at limit 1),
  'role', 'authenticated')::text, true);
set local role authenticated;
explain (analyze, buffers) select public.get_dashboard(array[(select b.id from public.branches b where b.org_id = (select id from public.organizations where slug = 'nuad-thai-spa') order by b.created_at limit 1)], (now() at time zone 'Asia/Kathmandu')::date);
rollback;

-- 4. get_dashboard, all branches
begin read only;
select set_config('request.jwt.claims', json_build_object('sub',
  (select u.id from public.users u where u.org_id = (select id from public.organizations where slug = 'nuad-thai-spa') and u.role = 'admin' order by u.created_at limit 1),
  'role', 'authenticated')::text, true);
set local role authenticated;
explain (analyze, buffers) select public.get_dashboard(array(select b.id from public.branches b where b.org_id = (select id from public.organizations where slug = 'nuad-thai-spa')), (now() at time zone 'Asia/Kathmandu')::date);
rollback;

-- 5. get_report_business_health, last 30 days, all branches
begin read only;
select set_config('request.jwt.claims', json_build_object('sub',
  (select u.id from public.users u where u.org_id = (select id from public.organizations where slug = 'nuad-thai-spa') and u.role = 'admin' order by u.created_at limit 1),
  'role', 'authenticated')::text, true);
set local role authenticated;
explain (analyze, buffers) select public.get_report_business_health(array(select b.id from public.branches b where b.org_id = (select id from public.organizations where slug = 'nuad-thai-spa')), (now() at time zone 'Asia/Kathmandu')::date - 29, (now() at time zone 'Asia/Kathmandu')::date);
rollback;

-- 6. get_report_therapist_performance, last 30 days, all branches
begin read only;
select set_config('request.jwt.claims', json_build_object('sub',
  (select u.id from public.users u where u.org_id = (select id from public.organizations where slug = 'nuad-thai-spa') and u.role = 'admin' order by u.created_at limit 1),
  'role', 'authenticated')::text, true);
set local role authenticated;
explain (analyze, buffers) select public.get_report_therapist_performance(array(select b.id from public.branches b where b.org_id = (select id from public.organizations where slug = 'nuad-thai-spa')), (now() at time zone 'Asia/Kathmandu')::date - 29, (now() at time zone 'Asia/Kathmandu')::date);
rollback;
