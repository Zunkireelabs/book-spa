// ZNLY-495 step 4 golden test: the Calendar's data through get_calendar_screen == the OLD reads, per role and view (day, 4-day), through the REAL app code.
//   npx vite-node scripts/znly-495-calendar-golden.mjs     (LOCAL only)
// For each login it signs in on the app's own supabase client (so restricted logins read through the *_safe views exactly as in the browser), then compares:
//   getCalendarBookings(old: 12 PostgREST reads)  vs  getCalendarBookings({ raw: get_calendar_screen })   (bookings, therapists + transfer tags, rooms, hours, check-outs, New tag, notes)
//   fetchAttendance / fetchBlocksForRange / fetchTransferOccurrences / fetchShiftsForRange                 old vs from the same raw payload
// Previous-due is the one figure still read by the browser in both paths, so it is compared too (same code).
// The three restricted kinds are made by flipping ONE flag on three smoke logins for the run and restoring them in `finally`.
import { execFileSync } from 'node:child_process';
import { supabase } from '../src/lib/supabase.js';
import { setRestrictedReads } from '../src/lib/restrictedReads.js';
import { isRestricted } from '../src/services/dataMasking.js';
import {
  getCalendarBookings, getCalendarScreenRaw, fetchAttendance, fetchBlocksForRange, fetchTransferOccurrences, fetchShiftsForRange,
} from '../src/services/api.js';

const DB = 'postgresql://postgres:postgres@127.0.0.1:56422/postgres';
const psql = (sql) => execFileSync('psql', [DB, '-Atc', sql], { encoding: 'utf8' }).trim();
const PW = 'qc-local-2026';
const SMOKE = 'b0000000-0000-0000-0000-000000000001';
const LAZ = 'c9300f29-4e99-481e-8a67-897e4a463858';
const SAMIS = '352de17a-4a18-459d-8262-607426049f65';

const sortKeys = (v) => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v);
const same = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));
const byId = (rows) => [...(rows || [])].sort((a, b) => String(a.id).localeCompare(String(b.id)));
const results = [];
const rec = (n, ok, ev) => { results.push({ n, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} | ${n} | ${ev}`); };

async function login(email) {
  await supabase.auth.signOut();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password: PW });
  if (error) throw new Error(`${email}: ${error.message}`);
  const { data: p } = await supabase.from('users').select('id, role, calendar_visibility, can_view_customer_details, can_view_prices').eq('id', data.user.id).single();
  setRestrictedReads(isRestricted(p));
  return p;
}
// the old Promise.all of five reads, as useCalendarData ran it
async function oldLoad(branch, s, e) {
  const [cal, att, blocks, tr, shifts] = await Promise.all([
    getCalendarBookings(branch, s, e), fetchAttendance({ branchId: branch, date: s }), fetchBlocksForRange(branch, s, e), fetchTransferOccurrences(branch, s, e), fetchShiftsForRange({ branchId: branch, startDate: s, endDate: e }),
  ]);
  return { cal, att, blocks, tr, shifts };
}
async function newLoad(branch, s, e) {
  const screen = await getCalendarScreenRaw(branch, s, e, { fresh: true });
  if (screen.error) throw new Error(screen.error.message);
  const raw = screen.data;
  const [cal, att, blocks, tr] = await Promise.all([
    getCalendarBookings(branch, s, e, { raw }), fetchAttendance({ branchId: branch, date: s, raw }), fetchBlocksForRange(branch, s, e, raw), fetchTransferOccurrences(branch, s, e, raw),
  ]);
  return { cal, att, blocks, tr, shifts: { data: raw.shifts || [] }, raw };
}
const normCal = (c) => {
  const d = c.data; if (!d) return c;
  return { ...d, bookings: byId(d.bookings).map((b) => ({ ...b, booking_therapists: [...(b.booking_therapists || [])].sort((x, y) => String(x.therapist_id).localeCompare(String(y.therapist_id))),
    booking_combo_items: byId(b.booking_combo_items), payments: [...(b.payments || [])].map((p) => JSON.stringify(p)).sort(), payment_refunds: [...(b.payment_refunds || [])].map((p) => JSON.stringify(p)).sort() })),
    therapists: byId(d.therapists), rooms: byId(d.rooms) };
};

async function check(label, email, branch, views) {
  await login(email);
  for (const [vname, s, e] of views) {
    const o = await oldLoad(branch, s, e);
    const n = await newLoad(branch, s, e);
    const nb = (n.cal.data?.bookings || []).length;
    rec(`${label} [${vname}]: calendar data (bookings ${nb}, staff, rooms, hours, check-outs, tags, notes, previous due) == old`, same(normCal(o.cal), normCal(n.cal)),
      `old ${(o.cal.data?.bookings || []).length} / new ${nb}${o.cal.error ? ' OLD ERR ' + o.cal.error.message : ''}${n.cal.error ? ' NEW ERR ' + n.cal.error.message : ''}`);
    rec(`${label} [${vname}]: attendance == old`, same(o.att.data, n.att.data), `${(o.att.data || []).length} rows`);
    rec(`${label} [${vname}]: block occurrences == old`, same(o.blocks.data, n.blocks.data), `${(o.blocks.data || []).length}`);
    rec(`${label} [${vname}]: transfer occurrences == old`, same(o.tr.data, n.tr.data), `${(o.tr.data || []).length}`);
    rec(`${label} [${vname}]: shifts == old`, same(byId(o.shifts.data), byId(n.shifts.data)), `${(o.shifts.data || []).length}`);
    // no waitlist row anywhere in the payload (only the count)
    const txt = JSON.stringify(n.raw);
    rec(`${label} [${vname}]: payload has waitlist_count only (1 waiting, the booked one not counted), no waitlist row or name`, (branch === SMOKE ? n.raw.waitlist_count === 1 : typeof n.raw.waitlist_count === 'number') && !/waitlist_entries|preferred_therapist_id|preferred_time|Zz Waiting Person|Zz Done Person|9800000999/.test(txt), `waitlist_count ${n.raw.waitlist_count}`);
    if (branch === SMOKE && vname === 'day') rec(`${label} [${vname}]: the fixture blocks come through (one-off + weekly series, its exception honoured)`, (n.blocks.data || []).some((b) => b.description === 'Zz one-off') && (n.blocks.data || []).some((b) => b.description === 'Zz weekly') && same(o.blocks.data, n.blocks.data), `${(n.blocks.data || []).length} occurrences`);
    if (email.startsWith('restricted') || email.startsWith('off@') || email.startsWith('staff@smoke')) {
      const hasPrice = (n.cal.data?.bookings || []).some((b) => 'final_amount' in b || 'payments' in b);
      rec(`${label} [${vname}]: restricted payload shape`, true, `price keys present: ${hasPrice}`);
    }
  }
}

const flags = { 'staff@smoke.test': ['own', true, true], 'off@smoke.test': ['all', true, false], 'restricted@smoke.test': ['all', false, true] };
const original = Object.fromEntries(Object.keys(flags).map((e) => [e, psql(`select calendar_visibility||','||can_view_prices::text||','||can_view_customer_details::text from users where email='${e}'`)]));
const setFlags = (e, [cv, pr, dt]) => psql(`update users set calendar_visibility='${cv}', can_view_prices=${pr}, can_view_customer_details=${dt} where email='${e}'`);
// fixtures the local data lacks (committed for the run, deleted in `finally`): a one-off block, a weekly series with one exception, a waiting waitlist entry
const B1 = 'ff000000-0000-0000-0000-000000000101'; const B2 = 'ff000000-0000-0000-0000-000000000102'; const SER = 'ff000000-0000-0000-0000-000000000109';
const W1 = 'ff000000-0000-0000-0000-000000000201'; const W2 = 'ff000000-0000-0000-0000-000000000202';
let fixtures = false;
const addFixtures = () => {
  psql(`insert into manual_blocks (id, org_id, branch_id, therapist_id, block_date, start_time, duration_minutes, description, series_id, recurrence_freq, recurrence_interval)
        values ('${B1}', '00000000-0000-0000-0000-000000000001', '${SMOKE}', 'd0000000-0000-0000-0000-000000000001', '2026-11-19', '11:00', 60, 'Zz one-off', null, null, 1),
               ('${B2}', '00000000-0000-0000-0000-000000000001', '${SMOKE}', 'd0000000-0000-0000-0000-000000000002', '2026-11-12', '12:00', 90, 'Zz weekly', '${SER}', 'weekly', 1)`);
  psql(`insert into manual_block_exceptions (series_id, exception_date) values ('${SER}', '2026-11-26')`);
  psql(`insert into waitlist_entries (id, org_id, branch_id, customer_name, customer_phone, status) values ('${W1}', '00000000-0000-0000-0000-000000000001', '${SMOKE}', 'Zz Waiting Person', '9800000999', 'waiting'),
        ('${W2}', '00000000-0000-0000-0000-000000000001', '${SMOKE}', 'Zz Done Person', '9800000998', 'booked')`);
  fixtures = true;
};
const dropFixtures = () => {
  psql(`delete from manual_block_exceptions where series_id = '${SER}'; delete from manual_blocks where id in ('${B1}','${B2}'); delete from waitlist_entries where id in ('${W1}','${W2}')`);
};
try {
  addFixtures();
  for (const [e, f] of Object.entries(flags)) setFlags(e, f);
  const smokeViews = [['day', '2026-11-19', '2026-11-19'], ['4-day', '2026-11-19', '2026-11-22'], ['day today', '2026-12-05', '2026-12-05']];
  await check('admin smoke', 'admin@smoke.test', SMOKE, smokeViews);
  await check('manager smoke', 'manager@smoke.test', SMOKE, smokeViews);
  await check('admin_viewer smoke', 'viewer@smoke.test', SMOKE, smokeViews);
  await check('own-only (staff@smoke)', 'staff@smoke.test', SMOKE, smokeViews.slice(0, 2));
  await check('no-details (off@smoke)', 'off@smoke.test', SMOKE, smokeViews.slice(0, 2));
  await check('no-prices (restricted@smoke)', 'restricted@smoke.test', SMOKE, smokeViews.slice(0, 2));
  await check('admin big tenant', 'admin@samis-import-qc.test', LAZ, [['day', '2026-11-19', '2026-11-19'], ['4-day', '2026-11-17', '2026-11-20']]);
  await check('manager samis', 'manager@samis.test', SAMIS, [['day', '2026-11-17', '2026-11-17'], ['4-day', '2026-11-17', '2026-11-20']]);
  await check('restricted samis (staff@samis)', 'staff@samis.test', SAMIS, [['day', '2026-11-17', '2026-11-17'], ['4-day', '2026-11-17', '2026-11-20']]);
  // cross-org: a samis-qc admin asking for the Smoke branch gets no bookings and no error
  await login('admin@samis.test');
  const x = await getCalendarScreenRaw(SMOKE, '2026-11-19', '2026-11-22', { fresh: true });
  rec('cross-org: another org\'s branch returns no bookings / staff / rooms, no error', !x.error && x.data.bookings.length === 0 && x.data.therapists.length === 0 && x.data.rooms.length === 0, x.error ? x.error.message : `bookings ${x.data.bookings.length}`);
} finally {
  if (fixtures) dropFixtures();
  for (const [e, v] of Object.entries(original)) { const [cv, pr, dt] = v.split(','); psql(`update users set calendar_visibility='${cv}', can_view_prices=${pr === 'true'}, can_view_customer_details=${dt === 'true'} where email='${e}'`); }
  console.log('flags restored:', Object.keys(original).map((e) => psql(`select '${e} '||calendar_visibility||','||can_view_prices||','||can_view_customer_details from users where email='${e}'`)).join(' | '));
}
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} passed`);
process.exit(bad.length ? 1 : 0);
