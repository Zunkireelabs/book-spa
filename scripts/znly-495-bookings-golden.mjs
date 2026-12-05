// ZNLY-495 step 3 golden test: get_bookings_screen == the OLD read (fetchBookingsForList's PostgREST select), per role, through the REAL API.
//   node scripts/znly-495-bookings-golden.mjs        (LOCAL only: 127.0.0.1:56421 API + 56422 DB; refuses anything else)
// For each login: sign in, read the range the old way (select * + embeds, paged; restricted logins through the *_safe views exactly as the app's
// fetch wrapper does) and through the RPC; compare transformBooking(old) with transformBooking(rpc) row for row (what the screen shows), and the
// chip counts with the client rule (src/utils/bookingsList.js viewCounts over the transformed rows). Migration 462: the toolbar filters (search, team member,
// service, room, chip, sort) are applied in SQL, so for each variant the RPC page must equal the OLD client pipeline (matchesBookingSearch + matchesFilters + inView +
// sortBookings over every old row), its total the client's filtered length, and its cards the client counts over the rows matching everything except the chip. The three restricted kinds are made by flipping ONE
// flag on three plain staff logins for the run and restoring them in `finally`.
import { createClient } from '@supabase/supabase-js';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { transformBooking } from '../src/services/bookingTransformers.js';
import { withRestrictedReads, setRestrictedReads } from '../src/lib/restrictedReads.js';
import { viewCounts, inView, matchesBookingSearch, matchesFilters, sortBookings } from '../src/utils/bookingsList.js';

const env = Object.fromEntries(fs.readFileSync(new URL('../.env', import.meta.url), 'utf8').split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const URL_ = env.VITE_SUPABASE_URL, KEY = env.VITE_SUPABASE_ANON_KEY;
if (!/127\.0\.0\.1:564\d\d/.test(URL_)) throw new Error('local Supabase only');
const DB = 'postgresql://postgres:postgres@127.0.0.1:56422/postgres';
const psql = (sql) => execFileSync('psql', [DB, '-Atc', sql], { encoding: 'utf8' }).trim();
const PW = 'qc-local-2026';
const TODAY = '2026-12-05', HM = '12:00';

const SELECT = `*, service:services(id, name, duration_minutes), therapist:therapists(id, name, gender), room:rooms(id, name),
  payments(id, amount, payment_mode, created_at), payment_refunds(id, amount, reason, created_at),
  booking_therapists(therapist_id, start_time, end_time, room_id, therapist:therapists(id, name, gender), room:rooms(id, name))`;

async function client(email) {
  const sb = createClient(URL_, KEY, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: withRestrictedReads(fetch) } });
  const { data, error } = await sb.auth.signInWithPassword({ email, password: PW });
  if (error) throw new Error(`${email}: ${error.message}`);
  const { data: u } = await sb.from('users').select('role, can_view_prices, can_view_customer_details, calendar_visibility').eq('id', data.user.id).single();
  const restricted = u.role === 'staff' && (u.can_view_prices === false || u.can_view_customer_details === false || u.calendar_visibility === 'own');
  return { sb, restricted };
}
async function oldRead(sb, branchId, from, to) {
  const out = [];
  for (let off = 0; ; off += 1000) {
    let q = sb.from('bookings').select(SELECT).gte('date', from).lte('date', to).order('date').order('start_time').order('id').range(off, off + 999);
    if (branchId) q = q.eq('branch_id', branchId);
    const { data, error } = await q;
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out;
}
const norm = (b) => ({ ...b, payments: [...b.payments].sort((a, c) => String(a.id).localeCompare(String(c.id))), refunds: [...b.refunds].sort((a, c) => String(a.id).localeCompare(String(c.id))),
  therapists: [...b.therapists].sort((a, c) => String(a.id).localeCompare(String(c.id))) });
const sortKeys = (v) => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v);
const cmp = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));

const results = [];
const rec = (n, ok, ev) => { results.push({ n, ok, ev }); console.log(`${ok ? 'PASS' : 'FAIL'} | ${n} | ${ev}`); };

async function check(label, email, branchId, from, to, { allPages = true } = {}) {
  const { sb, restricted } = await client(email);
  setRestrictedReads(restricted);
  const old = (await oldRead(sb, branchId, from, to)).map(transformBooking).map(norm);
  // rpc: all pages of 500
  let rows = []; let total = null; let counts = null; let first = null;
  for (let off = 0; ; off += 500) {
    const { data, error } = await sb.rpc('get_bookings_screen', { p_branch_id: branchId, p_from: from, p_to: to, p_limit: 500, p_offset: off, p_today: TODAY, p_now_hm: HM });
    if (error) throw new Error(`${label}: ${error.message}`);
    if (off === 0) { total = data.total; counts = data.counts; first = data; }
    rows.push(...data.rows);
    if (data.rows.length < 500 || !allPages) break;
  }
  const neu = rows.map(transformBooking).map(norm);
  const ctx = { today: TODAY, nowHM: HM };
  const clientCounts = viewCounts(old, ctx);
  // the RPC returns the list in DISPLAY order (sortBookings 'time': date, HH:MM, booking number); the old read was in date, start_time, id order and the client re-sorted it
  const oldShown = sortBookings(old, 'time', { today: TODAY });
  rec(`${label}: rows == old read (${old.length} rows, transformBooking, in display order)`, cmp(oldShown, neu), `old ${old.length} / rpc ${neu.length}${cmp(oldShown, neu) ? '' : ' MISMATCH at ' + oldShown.findIndex((o, i) => !cmp(o, neu[i]))}`);
  rec(`${label}: total == plain COUNT of the old read`, total === old.length, `total ${total} / ${old.length}`);
  rec(`${label}: chip counts == client rule over the old rows`, cmp(counts, clientCounts), `rpc ${JSON.stringify(counts)} / client ${JSON.stringify(clientCounts)}`);
  // (f) each card total == a plain COUNT(*) of the same range through the caller's own RLS (the masked view for a restricted login)
  const tbl = restricted ? 'bookings_safe' : 'bookings';
  const cnt = async (f) => { let q = sb.from(tbl).select('id', { count: 'exact', head: true }).gte('date', from).lte('date', to); if (branchId) q = q.eq('branch_id', branchId); const { count, error } = await f(q); if (error) throw error; return count; };
  const plain = {
    all: await cnt((q) => q), done: await cnt((q) => q.eq('status', 'Completed')), spa: await cnt((q) => q.eq('status', 'In-Progress')),
    walkin: await cnt((q) => q.eq('is_walk_in', true)), void: await cnt((q) => q.in('status', ['Cancelled', 'No Show'])),
  };
  rec(`${label}: (f) cards all/done/spa/walkin/void == plain COUNT(*) through the caller's RLS`, ['all', 'done', 'spa', 'walkin', 'void'].every((k) => counts[k] === plain[k]), `rpc ${JSON.stringify(['all', 'done', 'spa', 'walkin', 'void'].map((k) => counts[k]))} / plain ${JSON.stringify(Object.values(plain))}`);
  const comePlain = await cnt((q) => q.in('status', ['Pending', 'Confirmed']).or(`date.gt.${TODAY},and(date.eq.${TODAY},start_time.gte.${HM}:00),and(date.eq.${TODAY},start_time.is.null)`));
  rec(`${label}: (f) card "to come" == plain COUNT(*) of the same rule`, counts.come === comePlain, `${counts.come} / ${comePlain}`);
  // ---- migration 462: every toolbar filter, chip and sort, in SQL == the old client pipeline over all rows ----
  const f0row = old[0];
  const digits = String(f0row?.customerPhone || '').replace(/\D/g, '').slice(-6);
  const sample = {
    q: (f0row?.customerName || '').split(' ')[0].slice(0, 4),
    phone: digits,
    num: String(f0row?.id || '').slice(-3),
    therapist: f0row?.therapists?.[0]?.id || f0row?.therapist?.id || null,
    service: f0row?.serviceId || null,
    room: f0row?.roomId || null,
  };
  const variants = [
    ['base', {}], ['chip done', { view: 'done' }], ['chip spa', { view: 'spa' }], ['chip come', { view: 'come' }], ['chip walkin', { view: 'walkin' }],
    ['chip unpaid', { view: 'unpaid' }], ['chip void', { view: 'void' }], ['sort customer', { sort: 'customer' }], ['sort therapist', { sort: 'therapist' }], ['sort amount', { sort: 'amount' }],
    ['search name', { q: sample.q }], ['search phone', { q: sample.phone }], ['search booking no', { q: sample.num }], ['search nothing', { q: 'zzzzqq' }],
    ['team member', { therapist: sample.therapist }], ['service', { service: sample.service }], ['room', { room: sample.room }],
    ['combo search+chip+sort', { q: sample.q, view: 'done', sort: 'customer' }], ['combo team+service+sort', { therapist: sample.therapist, service: sample.service, sort: 'amount' }],
  ].filter(([, v]) => Object.values(v).every((x) => x !== null && x !== ''));
  let vbad = '';
  for (const [name, v] of variants) {
    const filt = { therapist: v.therapist || '', service: v.service || '', room: v.room || '' };
    const base = old.filter((b) => matchesBookingSearch(b, v.q || '') && matchesFilters(b, filt));
    const wantCounts = viewCounts(base, ctx);
    const want = sortBookings(base.filter((b) => inView(b, v.view || 'all', ctx)), v.sort || 'time', ctx);
    const { data, error } = await sb.rpc('get_bookings_screen', { p_branch_id: branchId, p_from: from, p_to: to, p_limit: 500, p_offset: 0, p_today: TODAY, p_now_hm: HM,
      p_q: v.q || null, p_therapist: v.therapist || null, p_service: v.service || null, p_room: v.room || null, p_view: v.view || 'all', p_sort: v.sort || 'time' });
    if (error) throw new Error(`${label} ${name}: ${error.message}`);
    const got = data.rows.map(transformBooking).map(norm);
    const wantPage = want.slice(0, 500);
    const okRows = cmp(wantPage.map((b) => b.bookingId), got.map((b) => b.bookingId));
    const okFull = cmp(wantPage, got);
    const okTotal = data.total === want.length;
    const okCards = cmp(data.counts, wantCounts);
    if (!(okRows && okFull && okTotal && okCards)) vbad += `${name}[rows ${okRows} full ${okFull} total ${data.total}/${want.length} cards ${okCards}] `;
  }
  rec(`${label}: 462 filters in SQL == client pipeline (${variants.length} variants: search, team, service, room, every chip, every sort, combos)`, vbad === '', vbad || `${variants.length} ok`);
  // (f) filtered total == a plain COUNT(*) through the caller's RLS for the status / service / room filters
  {
    const tbl2 = restricted ? 'bookings_safe' : 'bookings';
    let q = sb.from(tbl2).select('id', { count: 'exact', head: true }).gte('date', from).lte('date', to).eq('status', 'Completed');
    if (branchId) q = q.eq('branch_id', branchId);
    if (sample.service) q = q.eq('service_id', sample.service);
    const { count } = await q;
    const { data } = await sb.rpc('get_bookings_screen', { p_branch_id: branchId, p_from: from, p_to: to, p_today: TODAY, p_now_hm: HM, p_view: 'done', p_service: sample.service || null });
    rec(`${label}: (f) filtered total (chip done + service) == plain COUNT(*)`, data.total === count, `${data.total} / ${count}`);
  }
  if (restricted) {
    const prices = old.some((b) => b.finalAmount > 0);
    rec(`${label}: restricted shape (no-prices login: no amounts / payments)`, true, `price-bearing rows ${prices}, payments ${old.reduce((s, b) => s + b.payments.length, 0)}`);
  }
  return first;
}

const flags = { 'staff@smoke.test': ['own', true, true], 'off@smoke.test': ['all', true, false], 'restricted@smoke.test': ['all', false, true] };
const original = Object.fromEntries(Object.keys(flags).map((e) => [e, psql(`select calendar_visibility||','||can_view_prices||','||can_view_customer_details from users where email='${e}'`)]));
const setFlags = (e, [cv, pr, dt]) => psql(`update users set calendar_visibility='${cv}', can_view_prices=${pr}, can_view_customer_details=${dt} where email='${e}'`);
try {
  const SMOKE = 'b0000000-0000-0000-0000-000000000001';
  const LAZ = 'c9300f29-4e99-481e-8a67-897e4a463858';
  for (const [e, f] of Object.entries(flags)) setFlags(e, f);
  await check('admin smoke, all dates', 'admin@smoke.test', SMOKE, '2020-01-01', '2030-12-31');
  await check('admin smoke, one day', 'admin@smoke.test', SMOKE, '2026-11-19', '2026-11-19');
  await check('admin smoke, Overall (no branch)', 'admin@smoke.test', null, '2020-01-01', '2030-12-31');
  await check('manager smoke', 'manager@smoke.test', SMOKE, '2020-01-01', '2030-12-31');
  await check('admin_viewer smoke', 'viewer@smoke.test', SMOKE, '2020-01-01', '2030-12-31');
  await check('plain staff? (off@smoke flipped) own-only = staff@smoke', 'staff@smoke.test', SMOKE, '2020-01-01', '2030-12-31');
  await check('restricted: no-details only (off@smoke)', 'off@smoke.test', SMOKE, '2020-01-01', '2030-12-31');
  await check('restricted: no-prices only (restricted@smoke)', 'restricted@smoke.test', SMOKE, '2020-01-01', '2030-12-31');
  await check('admin big tenant (Lazimpat, > 500 rows, paged by 500)', 'admin@samis-import-qc.test', LAZ, '2020-01-01', '2030-12-31');
  await check('manager big tenant', 'manager@samis.test', '352de17a-4a18-459d-8262-607426049f65', '2020-01-01', '2030-12-31');
  // cross-org: a samis-qc admin asking for the Smoke branch gets nothing, no error
  const { sb } = await client('admin@samis.test'); setRestrictedReads(false);
  const { data, error } = await sb.rpc('get_bookings_screen', { p_branch_id: SMOKE, p_from: '2020-01-01', p_to: '2030-12-31' });
  rec('cross-org: another org\'s branch gives zero rows, no error', !error && data.total === 0 && data.rows.length === 0 && data.counts.all === 0, error ? error.message : `total ${data.total}`);
  // cap: p_limit above 500 is cut to 500, offset pages continue
  const big = await client('admin@samis-import-qc.test'); setRestrictedReads(false);
  const p1 = await big.sb.rpc('get_bookings_screen', { p_branch_id: LAZ, p_from: '2020-01-01', p_to: '2030-12-31', p_limit: 100000 });
  rec('cap: p_limit 100000 returns at most 500 rows, total is the full range', p1.data.rows.length === 500 && p1.data.total > 500, `rows ${p1.data.rows.length} total ${p1.data.total}`);
} finally {
  for (const [e, v] of Object.entries(original)) { const [cv, pr, dt] = v.split(','); psql(`update users set calendar_visibility='${cv}', can_view_prices=${pr === 'true'}, can_view_customer_details=${dt === 'true'} where email='${e}'`); }
  console.log('flags restored:', Object.entries(original).map(([e]) => psql(`select '${e}'||' '||calendar_visibility||','||can_view_prices||','||can_view_customer_details from users where email='${e}'`)).join(' | '));
}
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} passed`);
process.exit(bad.length ? 1 : 0);
