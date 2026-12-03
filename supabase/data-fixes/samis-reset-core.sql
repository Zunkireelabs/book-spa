-- CORE of samis-reset-to-import-state.sql (plain SQL, no psql syntax): run it inside ONE transaction after set_config('fix.org'|'fix.t'|'fix.del'|'fix.edit'|'fix.keep'|'fix.ack', ..., true).
-- Used by the psql wrapper and by import.mjs --pre-sql (cleanup + delta in the importer's own transaction). Do not run it on its own without a transaction.
create temp table _other_before on commit drop as
  select o.slug, (select count(*) from bookings b join branches r on r.id = b.branch_id where r.org_id = o.id) bk,
         (select coalesce(sum(b.final_amount), 0) from bookings b join branches r on r.id = b.branch_id where r.org_id = o.id) bk_sum,
         (select count(*) from payments p join bookings b on b.id = p.booking_id join branches r on r.id = b.branch_id where r.org_id = o.id) pay,
         (select coalesce(sum(p.amount), 0) from payments p join bookings b on b.id = p.booking_id join branches r on r.id = b.branch_id where r.org_id = o.id) pay_sum,
         (select count(*) from booking_tips t join bookings b on b.id = t.booking_id join branches r on r.id = b.branch_id where r.org_id = o.id) tips,
         (select count(*) from customers c where c.org_id = o.id) cust, (select count(*) from therapists th where th.org_id = o.id) staff
  from organizations o where o.slug <> current_setting('fix.org');

do $fix$
declare
  v_org uuid; v_t timestamptz := current_setting('fix.t')::timestamptz;
  v_del_n text[] := string_to_array(current_setting('fix.del'), ','); v_edit_n text[] := string_to_array(current_setting('fix.edit'), ',');
  v_ack text[] := string_to_array(current_setting('fix.ack'), ','); v_keep_n text[] := coalesce(nullif(string_to_array(current_setting('fix.keep'), ','), '{}'), '{}');
  v_n int; v_cols text; x record; v_known text[] := array[
    'bookings_normalize_phone','trg_00_bookings_stamp_allows_overlap','trg_advance_booking_window_check','trg_audit_booking_changes','trg_audit_bookings','trg_booking_number',
    'trg_booking_snapshots','trg_bookings_clear_acknowledgement','trg_bookings_no_future_status','trg_bookings_no_inactive_branch','trg_bookings_require_phone','trg_bookings_tier_reprice',
    'trg_compute_datetimes','trg_compute_final_amount','trg_enforce_booking_immutability','trg_enforce_therapist_required','trg_handle_booking_cancellation_refund',
    'trg_notify_big_discount_fyi','trg_notify_new_online_booking','trg_online_capacity_check','trg_online_closed_date_check','trg_room_capacity_check','trg_sync_booking_therapists',
    'trg_therapist_guards_check','trg_updated_at','trg_zz_bookings_therapist_junction_overlap','trg_booking_customer_copy'];
  -- kept ON: the junction sync (a restored therapist must re-sync booking_therapists), the audit pair and the booking-number trigger
  v_keep text[] := array['trg_sync_booking_therapists','trg_audit_bookings','trg_audit_booking_changes','trg_booking_number'];
begin
  select id into v_org from organizations where slug = current_setting('fix.org');
  if v_org is null then raise exception 'org % not found', current_setting('fix.org'); end if;

  create temp table _bk on commit drop as select b.id, b.booking_number, b.created_at, b.client_request_id from bookings b join branches r on r.id = b.branch_id where r.org_id = v_org;
  create temp table _del on commit drop as select id from _bk where booking_number = any (v_del_n);
  create temp table _edit on commit drop as select k.id, (select a.old_data from audit_logs a where a.table_name = 'bookings' and a.record_id = k.id and a.action_type = 'UPDATE'
                                                           and a.old_data is not null and a.changed_at > v_t order by a.changed_at, a.id limit 1) as old_data
                                            from _bk k where k.booking_number = any (v_edit_n);
  create temp table _kept on commit drop as select id from _bk where booking_number = any (v_keep_n);
  select count(*) into v_n from _kept; if v_n <> cardinality(v_keep_n) then raise exception 'keep list: only % of % booking numbers exist in org %', v_n, cardinality(v_keep_n), current_setting('fix.org'); end if;
  if exists (select 1 from _bk b where b.booking_number = any (v_keep_n) and (b.booking_number = any (v_del_n) or b.booking_number = any (v_edit_n))) then raise exception 'a kept booking is also on the delete/edit list: refuse'; end if;
  raise notice 'kept by owner: % booking(s), % payment(s) on them', cardinality(v_keep_n), (select count(*) from payments p join _kept k on k.id = p.booking_id);
  -- test customers: created after import_t. Deleted only when EVERY booking of theirs is on the delete list, otherwise abort.
  create temp table _cust on commit drop as select c.id from customers c where c.org_id = v_org and c.created_at > v_t;
  if exists (select 1 from _cust c join bookings b on b.customer_id = c.id where b.id not in (select id from _del)) then
    raise exception 'a customer created after import_t has bookings that are NOT on the delete list: refuse (decide by hand)'; end if;
  raise notice 'customers created after import_t: % (deleted with their bookings)', (select count(*) from _cust);
  select count(*) into v_n from _del; raise notice 'delete list: % of % booking numbers found (0 = already cleaned)', v_n, cardinality(v_del_n);
  if v_n not in (0, cardinality(v_del_n)) then raise exception 'only % of % delete numbers exist in org %: refuse (a wrong list could hit imported rows)', v_n, cardinality(v_del_n), current_setting('fix.org'); end if;
  if exists (select 1 from _del d join _bk k on k.id = d.id where k.created_at <= v_t) then raise exception 'a booking on the delete list was created before the import time: it is an imported row, refuse'; end if;
  if exists (select 1 from payments p join _del d on d.id = p.booking_id where p.notes like 'Fresha %') then raise exception 'a booking on the delete list carries Fresha import money: refuse'; end if;
  select count(*) into v_n from _edit; if v_n <> cardinality(v_edit_n) then raise exception 'only % of % edit numbers exist in org %', v_n, cardinality(v_edit_n), current_setting('fix.org'); end if;
  if exists (select 1 from _edit where old_data is null) then
    -- no UPDATE audit after import_t: either already restored with audit rows kept (then old_data of the first one still exists) or never edited: nothing to restore for that row
    raise notice '% edit booking(s) have no audit UPDATE after import_t: left as they are', (select count(*) from _edit where old_data is null);
    delete from _edit where old_data is null;
  end if;

  create temp table _pay on commit drop as select p.id from payments p join _bk k on k.id = p.booking_id where p.created_at > v_t and coalesce(p.notes, '') not like 'Fresha %' and p.booking_id not in (select id from _kept);
  select count(*) into v_n from _pay; raise notice 'test payments (non-Fresha, after import_t): %', v_n;

  -- everything else that points at those bookings/payments needs a human decision
  for x in select c.conrelid::regclass::text tbl, a.attname col, c.confrelid::regclass::text tgt from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
           where c.contype = 'f' and c.confrelid in ('public.bookings'::regclass, 'public.payments'::regclass)
             and c.conrelid::regclass::text not in ('payments', 'booking_tips', 'booking_therapists', 'booking_combo_items', 'notifications', 'outreach_messages', 'bill_numbers') loop
    execute format('select count(*) from %s where %I in (select id from %s)', x.tbl, x.col, case when x.tgt = 'bookings' then '_del union select id from _edit' else '_pay' end) into v_n;
    if v_n > 0 and x.tgt = 'bookings' then execute format('select count(*) from %s where %I in (select id from _del)', x.tbl, x.col) into v_n; end if;
    if v_n > 0 then raise exception '% row(s) in % (%) point at the test bookings/payments: needs a decision, not a blind delete', v_n, x.tbl, x.col; end if;
  end loop;

  for x in select c.conrelid::regclass::text tbl, a.attname col from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
           where c.contype = 'f' and c.confrelid = 'public.customers'::regclass and c.conrelid::regclass::text not in ('bookings', 'outreach_messages') loop
    execute format('select count(*) from %s where %I in (select id from _cust)', x.tbl, x.col) into v_n;
    if v_n > 0 then raise exception '% row(s) in % (%) point at a test customer: needs a decision, not a blind delete', v_n, x.tbl, x.col; end if;
  end loop;

  -- triggers: name them, refuse unknown ones unless acknowledged, disable all but the kept ones
  create temp table _trg on commit drop as select t.tgname::text tgname from pg_trigger t where t.tgrelid = 'public.bookings'::regclass and not t.tgisinternal and t.tgname <> all (v_keep);
  if exists (select 1 from pg_trigger t where t.tgrelid = 'public.bookings'::regclass and not t.tgisinternal and t.tgname <> all (v_known) and t.tgname <> all (v_ack)) then
    raise exception 'unknown bookings trigger(s): % (review, then pass -v ack_triggers="''a,b''")', (select string_agg(t.tgname, ', ') from pg_trigger t where t.tgrelid = 'public.bookings'::regclass and not t.tgisinternal and t.tgname <> all (v_known) and t.tgname <> all (v_ack));
  end if;
  raise notice 'DISABLED for the run (re-enabled and asserted at the end): %', (select string_agg(tgname, ', ' order by tgname) from _trg);
  for x in select tgname from _trg loop execute format('alter table public.bookings disable trigger %I', x.tgname); end loop;

  -- deletes
  delete from booking_tips t using _bk k where k.id = t.booking_id and t.created_at > v_t and coalesce(t.notes, '') not like 'Fresha %' and t.booking_id not in (select id from _kept);
  get diagnostics v_n = row_count; raise notice 'tips deleted: %', v_n;
  delete from payments p using _pay px where px.id = p.id; get diagnostics v_n = row_count; raise notice 'payments deleted: %', v_n;
  select count(*) into v_n from outreach_messages m where m.org_id = v_org and m.created_at > v_t; raise notice 'outreach_messages created after import_t: % (deleted only if tied to a test booking/customer)', v_n;
  delete from outreach_messages m where m.booking_id in (select id from _del) or m.customer_id in (select id from _cust); get diagnostics v_n = row_count; raise notice 'outreach_messages deleted: %', v_n;
  delete from bill_numbers bn where bn.org_id = v_org and bn.anchor_booking_id in (select id from _del); get diagnostics v_n = row_count; raise notice 'bill_numbers deleted (anchored on a deleted booking): %', v_n;
  delete from bill_links l where l.org_id = v_org and cardinality(l.booking_ids) > 0 and l.booking_ids <@ array(select id from _del); get diagnostics v_n = row_count; raise notice 'bill_links deleted: %', v_n;
  select count(*) into v_n from bill_links l where l.org_id = v_org and l.created_at > v_t; raise notice 'bill_links created after import_t that remain (not tied to the delete list): %', v_n;
  delete from notifications n using _del d where n.booking_id = d.id; get diagnostics v_n = row_count; raise notice 'notifications deleted: %', v_n;
  delete from bookings b using _del d where d.id = b.id; get diagnostics v_n = row_count; raise notice 'bookings deleted: %', v_n;
  delete from customers c using _cust tc where tc.id = c.id; get diagnostics v_n = row_count; raise notice 'test customers deleted: %', v_n;

  -- restore edited imported bookings from audit old_data (whole row; updated_at included, trg_updated_at is off)
  -- per edited booking: columns the old audit row does not have (added by a later migration: they keep their CURRENT value) and keys that are no longer columns (ignored)
  for x in select k.booking_number,
             (select string_agg(c.column_name, ',' order by c.ordinal_position) from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'bookings' and c.is_generated = 'NEVER' and not (e.old_data ? c.column_name)) as missing,
             (select string_agg(j.key, ',' order by j.key) from jsonb_object_keys(e.old_data) j(key) where not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'bookings' and c.column_name = j.key)) as extra
           from _edit e join _bk k on k.id = e.id order by k.booking_number loop
    raise notice 'restore % : columns missing from old_data (keep current value): %; old_data keys that are no longer columns (ignored): %', x.booking_number, coalesce(x.missing, '-'), coalesce(x.extra, '-');
  end loop;
  select string_agg(format('%I', column_name), ', ' order by ordinal_position) into v_cols from information_schema.columns
   where table_schema = 'public' and table_name = 'bookings' and column_name <> 'id' and is_generated = 'NEVER' and (is_identity = 'NO' or is_identity is null);
  execute format('update public.bookings b set (%1$s) = (select %2$s from jsonb_populate_record(b, e.old_data) x) from _edit e where e.id = b.id',
                 v_cols, (select string_agg('x.' || quote_ident(column_name), ', ' order by ordinal_position) from information_schema.columns
                           where table_schema = 'public' and table_name = 'bookings' and column_name <> 'id' and is_generated = 'NEVER' and (is_identity = 'NO' or is_identity is null)));
  get diagnostics v_n = row_count; raise notice 'bookings restored from audit: %', v_n;

  for x in select tgname from _trg loop execute format('alter table public.bookings enable trigger %I', x.tgname); end loop;
  if exists (select 1 from pg_trigger t where t.tgrelid = 'public.bookings'::regclass and not t.tgisinternal and t.tgenabled <> 'O') then raise exception 'a bookings trigger is not enabled again'; end if;
  if exists (select 1 from pg_trigger t where t.tgrelid in ('public.payments'::regclass, 'public.booking_tips'::regclass, 'public.booking_therapists'::regclass) and not t.tgisinternal and t.tgenabled <> 'O') then raise exception 'a payments/tips/junction trigger is off'; end if;
  raise notice 'all triggers on bookings/payments/booking_tips/booking_therapists are enabled (O)';
end
$fix$;

-- ASSERTS: the org equals the import report exactly, other orgs did not move. Any failure aborts and rolls back everything above.
do $assert$
declare v_org uuid; x record; v text;
begin
  select id into v_org from organizations where slug = current_setting('fix.org');
  with b as (select bk.* from bookings bk join branches r on r.id = bk.branch_id where r.org_id = v_org and bk.id not in (select id from _kept))
  select format('%s|%s|%s|%s|%s', (select count(*) from b), (select coalesce(sum(base_amount), 0) from b), (select coalesce(sum(discount_amount), 0) from b),
    (select string_agg(s || ':' || n, ',' order by s) from (select status::text s, count(*) n from b group by 1) q), (select count(*) from b where created_at > current_setting('fix.t')::timestamptz)) into v;
  raise notice 'bookings now: count|base|discount|by status|created after import_t = %', v;
  if split_part(v, '|', 1) <> '935' then raise exception 'ASSERT bookings: % <> 935', split_part(v, '|', 1); end if;
  if split_part(v, '|', 2)::numeric <> 1976464.00 or split_part(v, '|', 3)::numeric <> 74902.97 then raise exception 'ASSERT base/discount sums: %', v; end if;
  if split_part(v, '|', 4) <> 'Cancelled:213,Completed:555,Confirmed:146,No Show:21' then raise exception 'ASSERT status counts: %', split_part(v, '|', 4); end if;
  select string_agg(payment_mode || ':' || n || ':' || s, ',' order by payment_mode) into v from (select p.payment_mode, count(*) n, sum(p.amount) s from payments p join bookings b on b.id = p.booking_id join branches r on r.id = b.branch_id where r.org_id = v_org and b.id not in (select id from _kept) group by 1) q;
  raise notice 'payments now: %', v;
  if v <> 'Cash:191:243984.50,MobileBanking:310:418181.63,Other:46:124305.80' then raise exception 'ASSERT payments by mode: %', v; end if;
  select format('%s:%s', count(*), coalesce(sum(t.amount), 0)) into v from booking_tips t join bookings b on b.id = t.booking_id join branches r on r.id = b.branch_id where r.org_id = v_org and b.id not in (select id from _kept);
  if v <> '1:221.00' then raise exception 'ASSERT tips (rows:amount) %', v; end if;
  raise notice 'INCLUDING the kept bookings the org now has % bookings, % payments (%), final sum %', (select count(*) from bookings bk join branches r on r.id = bk.branch_id where r.org_id = v_org), (select count(*) from payments p join bookings bk on bk.id = p.booking_id join branches r on r.id = bk.branch_id where r.org_id = v_org), (select coalesce(sum(p.amount),0) from payments p join bookings bk on bk.id = p.booking_id join branches r on r.id = bk.branch_id where r.org_id = v_org), (select coalesce(sum(bk.final_amount),0) from bookings bk join branches r on r.id = bk.branch_id where r.org_id = v_org);
  raise notice 'customers % / staff % (customers: import left 1484; staff: import left 6, plus the extra team member that stays)',
    (select count(*) from customers where org_id = v_org), (select count(*) from therapists where org_id = v_org);
  for x in select a.* from _other_before a left join lateral (select o.slug,
         (select count(*) from bookings b join branches r on r.id = b.branch_id where r.org_id = o.id) bk, (select coalesce(sum(b.final_amount), 0) from bookings b join branches r on r.id = b.branch_id where r.org_id = o.id) bk_sum,
         (select count(*) from payments p join bookings b on b.id = p.booking_id join branches r on r.id = b.branch_id where r.org_id = o.id) pay,
         (select coalesce(sum(p.amount), 0) from payments p join bookings b on b.id = p.booking_id join branches r on r.id = b.branch_id where r.org_id = o.id) pay_sum,
         (select count(*) from booking_tips t join bookings b on b.id = t.booking_id join branches r on r.id = b.branch_id where r.org_id = o.id) tips,
         (select count(*) from customers c where c.org_id = o.id) cust, (select count(*) from therapists th where th.org_id = o.id) staff
       from organizations o where o.slug = a.slug) n on true
       where (a.bk, a.bk_sum, a.pay, a.pay_sum, a.tips, a.cust, a.staff) is distinct from (n.bk, n.bk_sum, n.pay, n.pay_sum, n.tips, n.cust, n.staff) loop
    raise exception 'ASSERT another org changed: %', x.slug;
  end loop;
  raise notice 'ALL ASSERTS PASSED: % equals the import report, other orgs unchanged', current_setting('fix.org');
end
$assert$;
