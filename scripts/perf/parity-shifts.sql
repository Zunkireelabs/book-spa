-- ZNLY-452 parity: old (mig 361 body, copied as _legacy) vs new therapist_shifts_for_range. Re-runnable. Needs mig 443 applied.
-- Run: psql -f scripts/perf/parity-shifts.sql   (as a role that can run SECURITY DEFINER fns; sets the caller org itself)
begin;
CREATE OR REPLACE FUNCTION public.therapist_shifts_for_range_legacy(p_branch_id uuid, p_from_date date, p_to_date date)
 RETURNS TABLE(therapist_id uuid, shift_date date, works boolean, start_time time without time zone, end_time time without time zone, source text, breaks jsonb, off jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF p_to_date - p_from_date > 92 THEN
    RAISE EXCEPTION 'therapist_shifts_for_range_legacy: range may not exceed 92 days';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches br WHERE br.id = p_branch_id AND br.org_id = (SELECT get_user_org_id())) THEN
    RETURN;  -- not this caller's organization
  END IF;

  RETURN QUERY
  SELECT t.id, d.d::date,
         (sh->>'works')::boolean,
         CASE WHEN sh->>'start' IS NULL THEN NULL ELSE (sh->>'start')::time END,
         CASE WHEN sh->>'end' IS NULL THEN NULL WHEN sh->>'end' = '24:00' THEN '23:59:59'::time ELSE (sh->>'end')::time END,
         sh->>'source',
         sh->'breaks',
         COALESCE((SELECT jsonb_agg(jsonb_build_object('code', u.code, 'reason', u.reason, 'label', u.label,
                          'start', public.minutes_to_hhmm(u.start_min), 'end', public.minutes_to_hhmm(u.end_min),
                          'start_min', u.start_min, 'end_min', u.end_min) ORDER BY u.start_min)
                     FROM public.therapist_unavailable_ranges(t.id, d.d::date, p_branch_id) u
                    WHERE u.code IN ('ON_LEAVE', 'BLOCKED', 'OTHER_BRANCH')), '[]'::jsonb)
  FROM public.therapists t
  CROSS JOIN generate_series(p_from_date::timestamp, p_to_date::timestamp, interval '1 day') AS d(d)
  CROSS JOIN LATERAL public.therapist_shift_for(t.id, d.d::date, p_branch_id) AS sh
  WHERE t.is_active = true
    AND (t.branch_id = p_branch_id OR public._therapist_visits_branch_on(t.id, p_branch_id, d.d::date))  -- ZNLY-113: visitors only on window days
  ORDER BY t.id, d.d;
END;
$function$;

-- (triggers off while seeding: they would reject some edge rows, and we want those rows to exist)
set local session_replication_role = replica;
-- Synthetic coverage (all rolled back at the end): leave, half-day with/without explicit times, roster day off, overrides with breaks,
-- recurring + whole-location + cancelled + excepted blocks, two visits into one branch on one day, a transfer to another branch.
do $$
declare t record; k int; c date := current_date; r int := 0; a uuid; o uuid; hb uuid; ob uuid; ser uuid;
begin
  select id into hb from public.branches where name = 'Smoke Branch' limit 1;
  select id into ob from public.branches where name = 'QC Nuad Second' limit 1;
  for t in select th.id, th.branch_id, row_number() over (order by th.id) rn from public.therapists th where th.is_active loop
    for k in 0..20 loop
      case (t.rn + k) % 8
        when 0 then insert into public.therapist_attendance(branch_id, therapist_id, date, status) values (t.branch_id, t.id, c + k, 'Leave') on conflict do nothing;
        when 1 then insert into public.therapist_attendance(branch_id, therapist_id, date, status) values (t.branch_id, t.id, c + k, '1st-Half Day') on conflict do nothing;
        when 2 then insert into public.therapist_attendance(branch_id, therapist_id, date, status, off_start, off_end) values (t.branch_id, t.id, c + k, '2nd-Half Day', '14:00', '17:30') on conflict do nothing;
        when 3 then insert into public.staff_roster_overrides(therapist_id, branch_id, override_date, is_day_off) values (t.id, t.branch_id, c + k, true) on conflict do nothing;
        when 4 then
          insert into public.staff_roster_overrides(therapist_id, branch_id, override_date, is_day_off, start_time, end_time) values (t.id, t.branch_id, c + k, false, '08:00', '23:00') on conflict do nothing returning id into o;
          if o is not null then insert into public.staff_roster_override_breaks(roster_override_id, name, start_time, end_time, sort_order) values (o, 'lunch', '13:00', '14:00', 0), (o, 'tea', '16:00', '16:15', 1); end if; o := null;
        when 5 then
          insert into public.staff_roster_overrides(therapist_id, branch_id, override_date, is_day_off, start_time, end_time) values (t.id, t.branch_id, c + k, false, '10:00', '15:00') on conflict do nothing returning id into o;
          insert into public.therapist_attendance(branch_id, therapist_id, date, status) values (t.branch_id, t.id, c + k, '2nd-Half Day') on conflict do nothing; o := null;
        when 6 then insert into public.therapist_attendance(branch_id, therapist_id, date, status) values (t.branch_id, t.id, c + k, 'Sick Leave') on conflict do nothing;
        else null;
      end case;
    end loop;
  end loop;
  -- blocks: weekly recurring with an exception, daily limited by count, whole-location, room-only (ignored), cancelled
  select id into a from public.users where org_id = (select org_id from public.branches where id = hb) limit 1;
  ser := gen_random_uuid();
  insert into public.manual_blocks(org_id, branch_id, therapist_id, block_date, start_time, duration_minutes, description, recurrence_freq, recurrence_interval, recurrence_count, series_id, is_cancelled)
    select b.org_id, hb, (select id from public.therapists where branch_id = hb and is_active order by id limit 1), c - 3, '11:00', 90, 'weekly', 'weekly', 1, 12, ser, false from public.branches b where b.id = hb;
  insert into public.manual_block_exceptions(series_id, exception_date) values (ser, c + 4);
  insert into public.manual_blocks(org_id, branch_id, block_date, start_time, duration_minutes, description, recurrence_freq, recurrence_interval, recurrence_count, series_id, is_cancelled)
    select b.org_id, hb, c, '12:00', 30, 'whole-location daily', 'daily', 2, 5, gen_random_uuid(), false from public.branches b where b.id = hb;
  insert into public.manual_blocks(org_id, branch_id, block_date, start_time, duration_minutes, description, series_id, is_cancelled)
    select b.org_id, hb, c + 1, '20:30', 120, 'late block clamps at midnight', gen_random_uuid(), false from public.branches b where b.id = hb;
  insert into public.manual_blocks(org_id, branch_id, block_date, start_time, duration_minutes, description, recurrence_freq, recurrence_interval, series_id, is_cancelled)
    select b.org_id, hb, c - 10, '09:00', 60, 'monthly', 'monthly', 1, gen_random_uuid(), false from public.branches b where b.id = hb;
  insert into public.manual_blocks(org_id, branch_id, block_date, start_time, duration_minutes, description, series_id, is_cancelled, therapist_id)
    select b.org_id, hb, c + 2, '09:00', 60, 'cancelled', gen_random_uuid(), true, (select id from public.therapists where branch_id = hb and is_active order by id limit 1) from public.branches b where b.id = hb;
  -- transfers: Smoke therapist 1 visits QC Nuad Second twice on c+2 (two windows) ; therapist 2 on c+5..c+8; therapist 3 from QC (none) -> Smoke
  for t in select th.id, row_number() over (order by th.id) rn from public.therapists th where th.branch_id = hb and th.is_active order by th.id limit 3 loop
    if t.rn = 1 then
      insert into public.staff_transfers(therapist_id, org_id, from_branch_id, to_branch_id, effective_date, start_time, revert_at, reverted, reverted_at, is_permanent, is_return_leg, applied)
        select t.id, b.org_id, hb, ob, c + 2, '10:00', ((c + 2) + time '12:00') at time zone 'Asia/Kathmandu', true, ((c + 2) + time '12:00') at time zone 'Asia/Kathmandu', false, false, true from public.branches b where b.id = hb;
      insert into public.staff_transfers(therapist_id, org_id, from_branch_id, to_branch_id, effective_date, start_time, revert_at, reverted, is_permanent, is_return_leg, applied)
        select t.id, b.org_id, hb, ob, c + 2, '15:00', ((c + 2) + time '18:30') at time zone 'Asia/Kathmandu', false, false, false, true from public.branches b where b.id = hb;
    elsif t.rn = 2 then
      insert into public.staff_transfers(therapist_id, org_id, from_branch_id, to_branch_id, effective_date, start_time, revert_at, reverted, is_permanent, is_return_leg, applied)
        select t.id, b.org_id, hb, ob, c + 5, null, ((c + 8) + time '23:00') at time zone 'Asia/Kathmandu', false, false, false, true from public.branches b where b.id = hb;
    else
      insert into public.staff_transfers(therapist_id, org_id, from_branch_id, to_branch_id, effective_date, start_time, revert_at, reverted, reverted_at, is_permanent, is_return_leg, applied)
        select t.id, b.org_id, hb, ob, c - 2, '09:00', ((c + 3) + time '09:00') at time zone 'Asia/Kathmandu', true, ((c + 1) + time '09:00') at time zone 'Asia/Kathmandu', false, false, true from public.branches b where b.id = hb;
    end if;
  end loop;
end $$;

set local session_replication_role = origin;

-- Compare per branch, for the windows given. Sets the caller as an admin of the branch's org.
create temp table parity_result(branch text, win text, old_rows int, new_rows int, old_minus_new int, new_minus_old int);
do $$
declare b record; w record; u uuid; o int; n int; d1 int; d2 int; pass int;
begin
  for pass in 1..2 loop
  if pass = 2 then update public.branches set open_time = '11:00', close_time = '17:00'; end if;
  for b in select br.id, br.name, br.org_id from public.branches br loop
    select id into u from public.users where org_id = b.org_id and role = 'admin' limit 1;
    if u is null then select id into u from public.users where org_id = b.org_id limit 1; end if;
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    for w in select * from (values
        ('today-30..+30', current_date - 30, current_date + 30),
        ('4 days', current_date, current_date + 3),
        ('30 days back', current_date - 30, current_date),
        ('transfer/leave window 15-25 Nov', date '2026-11-15', date '2026-11-25'),
        ('single day', current_date, current_date)) as x(name, f, t) loop
      create temp table _o on commit drop as select s.therapist_id, s.shift_date, s.works, s.start_time, s.end_time, s.source, s.breaks,
        (select coalesce(jsonb_agg(e order by e::text), '[]') from jsonb_array_elements(s.off) e) as off from public.therapist_shifts_for_range_legacy(b.id, w.f, w.t) s;
      create temp table _n on commit drop as select s.therapist_id, s.shift_date, s.works, s.start_time, s.end_time, s.source, s.breaks,
        (select coalesce(jsonb_agg(e order by e::text), '[]') from jsonb_array_elements(s.off) e) as off from public.therapist_shifts_for_range(b.id, w.f, w.t) s;
      select count(*) into o from _o; select count(*) into n from _n;
      select count(*) into d1 from (select * from _o except select * from _n) q;
      select count(*) into d2 from (select * from _n except select * from _o) q;
      insert into parity_result values (b.name || ' / pass ' || pass, w.name, o, n, d1, d2);
      drop table _o; drop table _n;
    end loop;
  end loop;
  end loop;
end $$;
select * from parity_result order by branch, win;
select 'TOTAL diffs' as k, coalesce(sum(old_minus_new + new_minus_old), 0) as diffs, sum(old_rows) as rows_compared from parity_result;
-- Coverage proof: the synthetic cases above really appear in the compared output (new function, last branch's caller).
select b.name as branch, s.source, e->>'code' as off_code, e->>'reason' as off_reason, count(*) as rows
  from public.branches b
  cross join lateral public.therapist_shifts_for_range(b.id, current_date - 30, current_date + 30) s
  left join lateral jsonb_array_elements(s.off) e on true
 where b.org_id = '00000000-0000-0000-0000-000000000001'
 group by 1, 2, 3, 4 order by 1, 2, 3, 4;
rollback;
