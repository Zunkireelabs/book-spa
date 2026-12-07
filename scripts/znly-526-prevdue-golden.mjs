// ZNLY-526 golden test: the calendar's "previous due" from get_calendar_screen (migration 471, SQL) == the OLD client lookup (getCalendarBookings
// without raw rows: its 2 bookings reads + summarizeMoney), per booking, to the paisa, per login, through the REAL app code.
//   npx vite-node scripts/znly-526-prevdue-golden.mjs     (LOCAL only)
// Logins: admin, manager, staff, staff own-only, no-details, no-prices, fully restricted, a non-staff viewer without details (smoke, rule OFF) and admin /
// staff / restricted (samis-import-qc, rule ON). The restricted kinds are made by setting flags on the smoke logins, restored in `finally`.
// Dates: today plus the days on which a due booking's owner is on the calendar (so phone-only owners, refunds and part payments are covered).
import { execFileSync } from 'node:child_process';
import { supabase } from '../src/lib/supabase.js';
import { setRestrictedReads } from '../src/lib/restrictedReads.js';
import { isRestricted } from '../src/services/dataMasking.js';
import { getCalendarBookings, getCalendarScreenRaw } from '../src/services/api.js';
import { invalidateSharedReads } from '../src/lib/sharedRead.js';
import { nepalToday } from '../src/utils/nepalTime.js';

const DB = 'postgresql://postgres:postgres@127.0.0.1:56422/postgres';
const psql = (sql) => execFileSync('psql', [DB, '-Atc', sql], { encoding: 'utf8' }).trim();
const PW = execFileSync('sed', ['-nE', "s/.*const PW *= *['\"]([^'\"]+)['\"].*/\\1/p", new URL('./znly-495-panel-golden.mjs', import.meta.url).pathname], { encoding: 'utf8' }).split('\n')[0];
const SMOKE = 'b0000000-0000-0000-0000-000000000001';
const SQC = psql("select b.id from branches b join organizations o on o.id = b.org_id where o.slug = 'samis-import-qc' and b.name = 'Lazimpat'");
const TODAY = nepalToday();

const results = [];
const rec = (n, ok, ev) => { results.push({ n, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} | ${n} | ${ev}`); };

async function login(email) {
  await supabase.auth.signOut();
  invalidateSharedReads();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password: PW });
  if (error) throw new Error(`${email}: ${error.message}`);
  const { data: p } = await supabase.from('users').select('id, role, calendar_visibility, can_view_customer_details, can_view_prices').eq('id', data.user.id).single();
  setRestrictedReads(isRestricted(p));
  return p;
}

// days where some due booking (In-Progress / Completed, price > paid) has another booking of the same owner on the calendar
const dueDays = (branch) => psql(`
  with due as (
    select b.id, b.customer_id, normalize_phone_e164(b.customer_phone) ph from bookings b
    where b.branch_id = '${branch}' and b.status in ('In-Progress','Completed')
      and round(coalesce(b.final_amount,0)*100) > greatest(coalesce((select sum(round(p.amount*100)) from payments p where p.booking_id=b.id),0)
                                                      - coalesce((select sum(round(r.amount*100)) from payment_refunds r where r.booking_id=b.id),0),0)
  )
  select string_agg(d::text, ',') from (
    select distinct x.date d from bookings x join due on due.id <> x.id
      and ((x.customer_id is not null and due.customer_id = x.customer_id) or (x.customer_id is null and due.customer_id is null and due.ph = normalize_phone_e164(x.customer_phone)))
    where x.branch_id = '${branch}' and x.status not in ('Cancelled','No Show') order by 1 desc limit 6) q`).split(',').filter(Boolean);

const fixSeen = [];
const show = (v) => (v === undefined ? 'undefined' : JSON.stringify(v));
async function checkLogin(label, branch, days) {
  let n = 0, keys = 0; const bad = [];
  for (const d of days) {
    invalidateSharedReads();
    const old = await getCalendarBookings(branch, d, d); // no raw rows: the old client lookup
    const screen = await getCalendarScreenRaw(branch, d, d, { fresh: true });
    if (old.error || screen.error) { bad.push(`${d}: error ${old.error?.message || screen.error?.message}`); continue; }
    if (!('previous_due' in screen.data)) { bad.push(`${d}: payload has no previous_due (migration 471 not applied?)`); continue; }
    const nw = await getCalendarBookings(branch, d, d, { raw: screen.data });
    const byId = new Map((nw.data?.bookings || []).map((b) => [b.bookingId || b.id, b.previousDue]));
    for (const b of old.data?.bookings || []) {
      const id = b.bookingId || b.id;
      n += 1;
      if (b.previousDue) keys += 1;
      if (label === 'smoke admin' && FIX.includes(id)) fixSeen.push(`${id === FIX[0] ? 'phone-only' : 'refund'} ${show(byId.get(id))}`);
      if (show(b.previousDue) !== show(byId.get(id))) bad.push(`${d} ${id}: old ${show(b.previousDue)} new ${show(byId.get(id))}`);
    }
    if ((old.data?.bookings || []).length !== byId.size) bad.push(`${d}: ${old.data?.bookings?.length} rows old vs ${byId.size} new`);
  }
  rec(`${label}: ${days.length} days, ${n} bookings (${keys} with a previous due) identical`, bad.length === 0 && n > 0, bad.length ? `\n  ${bad.slice(0, 8).join('\n  ')}` : 'identical');
}

const flagged = ['staff@smoke.test', 'off@smoke.test', 'restricted@smoke.test', 'viewer@smoke.test'];
const original = Object.fromEntries(flagged.map((e) => [e, psql(`select calendar_visibility||','||can_view_prices::text||','||can_view_customer_details::text from users where email='${e}'`)]));
const setFlags = (e, cv, pr, dt) => psql(`update users set calendar_visibility='${cv}', can_view_prices=${pr}, can_view_customer_details=${dt} where email='${e}'`);
// Fixtures (deleted in `finally`; no payment on them, so they delete cleanly): two Confirmed bookings on FIX_DAY for the owners of an existing
// phone-only due (customer_id null, same phone) and of an existing due that has a refund, so both cases show a previous due on a checked day.
const FIX_DAY = '2026-12-14';
const FIX = ['ff000000-0000-4000-8000-000000526001', 'ff000000-0000-4000-8000-000000526002'];
const fixture = (id, src, at, cidSql) => psql(`insert into bookings (id, branch_id, service_id, therapist_id, room_id, customer_id, customer_name, customer_phone, date, start_time, end_time,
    start_datetime, end_datetime, status, base_amount, final_amount, service_price_snapshot, service_duration_snapshot, service_name_snapshot)
  select '${id}', b.branch_id, b.service_id, b.therapist_id, b.room_id, ${cidSql}, b.customer_name, b.customer_phone, '${FIX_DAY}', '${at}', '${at}'::time + interval '30 minutes',
    ('${FIX_DAY} ${at}'::timestamp at time zone 'Asia/Kathmandu'), ('${FIX_DAY} ${at}'::timestamp + interval '30 minutes') at time zone 'Asia/Kathmandu',
    'Confirmed', b.base_amount, b.final_amount, b.service_price_snapshot, 30, b.service_name_snapshot from bookings b where b.id = '${src}'`);
let fixtures = false;
try {
  const phoneDue = psql(`select b.id from bookings b where b.branch_id = '${SMOKE}' and b.customer_id is null and b.status in ('In-Progress','Completed')
    and length(normalize_phone_e164(b.customer_phone)) >= 11 and coalesce((select sum(p.amount) from payments p where p.booking_id = b.id), 0) < b.final_amount order by b.date, b.id limit 1`);
  const refundDue = psql(`select b.id from bookings b where b.branch_id = '${SMOKE}' and b.customer_id is not null and b.status in ('In-Progress','Completed')
    and exists (select 1 from payment_refunds r where r.booking_id = b.id)
    and round(b.final_amount*100) > greatest(coalesce((select sum(round(p.amount*100)) from payments p where p.booking_id=b.id),0) - coalesce((select sum(round(r.amount*100)) from payment_refunds r where r.booking_id=b.id),0),0)
    order by b.date, b.id limit 1`);
  fixtures = true;
  fixture(FIX[0], phoneDue, '10:00', 'null');
  fixture(FIX[1], refundDue, '11:00', 'b.customer_id');
  console.log(`fixtures on ${FIX_DAY}: phone-only owner of ${phoneDue}, owner of refunded due ${refundDue}`);
  const smokeDays = [...new Set([TODAY, FIX_DAY, ...dueDays(SMOKE)])];
  const sqcDays = [...new Set([TODAY, ...dueDays(SQC)])];
  console.log(`smoke days ${smokeDays.join(' ')} | samis-import-qc days ${sqcDays.join(' ')}`);
  // coverage: owners on screen that are phone-only, and due rows with a refund / a part payment, in the branches checked
  console.log('coverage:', psql(`select string_agg(x, ' | ') from (
    select br.name || ': phone-only dues ' || count(*) filter (where b.customer_id is null) || ', refunded dues ' || count(*) filter (where exists(select 1 from payment_refunds r where r.booking_id=b.id))
      || ', part-paid dues ' || count(*) filter (where exists(select 1 from payments p where p.booking_id=b.id)) x
    from bookings b join branches br on br.id=b.branch_id
    where b.branch_id in ('${SMOKE}','${SQC}') and b.status in ('In-Progress','Completed')
      and round(coalesce(b.final_amount,0)*100) > greatest(coalesce((select sum(round(p.amount*100)) from payments p where p.booking_id=b.id),0)
                                                      - coalesce((select sum(round(r.amount*100)) from payment_refunds r where r.booking_id=b.id),0),0)
    group by br.name) q`));
  const passes = [
    ['admin', 'admin@smoke.test', null],
    ['manager', 'manager@smoke.test', null],
    ['staff', 'staff@smoke.test', ['all', true, true]],
    ['staff own-only', 'staff@smoke.test', ['own', true, true]],
    ['no-details', 'off@smoke.test', ['all', true, false]],
    ['no-prices', 'restricted@smoke.test', ['all', false, true]],
    ['restricted (own, no prices, no details)', 'restricted@smoke.test', ['own', false, false]],
    ['viewer (admin_viewer) without details', 'viewer@smoke.test', ['all', true, false]],
  ];
  for (const [label, email, f] of passes) {
    if (f) setFlags(email, ...f);
    await login(email);
    await checkLogin(`smoke ${label}`, SMOKE, smokeDays);
  }
  rec('fixtures: the phone-only owner and the refunded-due owner both show a previous due (admin)', fixSeen.length === 2 && fixSeen.every((x) => !x.endsWith('null') && !x.endsWith('undefined')), fixSeen.join(' | '));
  for (const [label, email] of [['admin', 'admin@samis-import-qc.test'], ['staff', 'staff@samis-import-qc.test'], ['restricted', 'restricted@samis-import-qc.test']]) {
    try { await login(email); } catch (e) { console.log(`SKIP | samis-import-qc ${label} | cannot sign in locally (${e.message}): not checked`); continue; }
    await checkLogin(`samis-import-qc ${label}`, SQC, sqcDays);
  }
} finally {
  if (fixtures) psql(`delete from bookings where id in ('${FIX[0]}', '${FIX[1]}')`);
  for (const [e, v] of Object.entries(original)) { const [cv, pr, dt] = v.split(','); setFlags(e, cv, pr === 'true', dt === 'true'); }
  console.log('flags restored:', flagged.map((e) => psql(`select '${e} '||calendar_visibility||','||can_view_prices||','||can_view_customer_details from users where email='${e}'`)).join(' | '));
  await supabase.auth.signOut();
}
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} passed`);
process.exit(bad.length ? 1 : 0);
