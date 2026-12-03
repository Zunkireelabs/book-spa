-- READ-ONLY inventory (ZNLY-391): every table row of one org created or updated after a point in time. Counts only, no row contents.
-- Run:  psql "$URL" -v ON_ERROR_STOP=1 -c "set default_transaction_read_only=on" -v org=samis -v t="'2026-11-23 00:15:00+00'" -f this.sql
-- (t = the import's transaction time; every imported booking shares one updated_at, see the first query). Works in a read-only session (no temp tables).
\set QUIET on
\echo '== 1. import batches: imported bookings share one updated_at per run (take T just after the LAST import run)'
select b.updated_at::text as updated_at, count(*) from bookings b join branches r on r.id = b.branch_id join organizations o on o.id = r.org_id
where o.slug = :'org' and b.client_request_id is not null group by 1 order by 2 desc limit 5;
\echo '== 2. all tables: rows of the org created / updated after T (path = how the row is tied to the org)'
with o as (select id from organizations where slug = :'org'),
cand as (
  select c.table_name tn,
    case when bool_or(c.column_name = 'org_id') then format('org_id = %L', (select id from o))
         when bool_or(c.column_name = 'branch_id') then format('branch_id in (select id from branches where org_id = %L)', (select id from o))
         when bool_or(c.column_name = 'booking_id') then format('booking_id in (select b.id from bookings b join branches r on r.id = b.branch_id where r.org_id = %L)', (select id from o))
         when bool_or(c.column_name = 'customer_id') then format('customer_id in (select id from customers where org_id = %L)', (select id from o))
         when bool_or(c.column_name = 'therapist_id') then format('therapist_id in (select id from therapists where org_id = %L)', (select id from o)) end as w,
    case when bool_or(c.column_name = 'org_id') then 'org_id' when bool_or(c.column_name = 'branch_id') then 'branch' when bool_or(c.column_name = 'booking_id') then 'booking'
         when bool_or(c.column_name = 'customer_id') then 'customer' when bool_or(c.column_name = 'therapist_id') then 'therapist' end as path,
    -- created-like column: first present of this priority list; else any other *_at timestamp column (shown in the "dated_by" column)
    coalesce((array_agg(c.column_name order by array_position(array['created_at','changed_at','fixed_at','recorded_at','sent_at','logged_at','inserted_at'], c.column_name::text)) filter (where c.column_name in ('created_at','changed_at','fixed_at','recorded_at','sent_at','logged_at','inserted_at')))[1],
             min(c.column_name) filter (where c.data_type like 'timestamp%' and c.column_name like '%\_at' and c.column_name not in ('updated_at','deleted_at')), 'null') cc,
    coalesce(max(c.column_name) filter (where c.column_name = 'updated_at'), 'null') uc
  from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
  where c.table_schema = 'public' group by c.table_name),
res as (
  select tn, path, cc, uc, (xpath('/row/n/text()', x))[1]::text::int total, (xpath('/row/a/text()', x))[1]::text::int created_after, (xpath('/row/u/text()', x))[1]::text::int updated_after
  from (select tn, path, cc, uc, query_to_xml(format('select count(*) n, count(*) filter (where %1$I > %2$L) a, count(*) filter (where %3$I > %2$L) u from public.%4$I where %5$s',
        case cc when 'null' then uc else cc end, :t, case uc when 'null' then cc else uc end, tn, w), false, true, '') x
        from cand where w is not null and (cc <> 'null' or uc <> 'null')) q)
select tn as table, path, case when cc = 'null' then uc else cc end as dated_by, total, created_after, updated_after from res where created_after > 0 or updated_after > 0 order by created_after + updated_after desc, tn;
\echo '== 2b. the organization row itself (settings, payment methods, flags) and per-table detail for config'
select 'organizations' as table, (updated_at > :t) as updated_after_t, updated_at::text from organizations where slug = :'org';
\echo '== 3a. tables TIED to the org but with NO usable timestamp column: NOT dated by this script, so rows added after T are invisible here (check by hand)'
with cols as (select c.table_name tn, bool_or(c.column_name in ('org_id','branch_id','booking_id','customer_id','therapist_id')) tied,
       bool_or(c.data_type like 'timestamp%' and (c.column_name like '%\_at') ) has_ts
     from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE' where c.table_schema = 'public' group by 1)
select tn as table from cols where tied and not has_ts order by 1;
\echo '== 3b. tables with no org/branch/booking/customer/therapist column at all (cannot be tied to the org by this script):'
select c.table_name from information_schema.tables c where c.table_schema = 'public' and c.table_type = 'BASE TABLE'
  and not exists (select 1 from information_schema.columns k where k.table_schema = 'public' and k.table_name = c.table_name and k.column_name in ('org_id', 'branch_id', 'booking_id', 'customer_id', 'therapist_id')) order by 1;
