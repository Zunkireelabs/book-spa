// ZNLY-495 step 5 parity test: get_dashboard_screen (needs) == lib/dashboardNeeds.needsOf over the old fetchNeeds reads, per role, with FIXTURES for every kind and boundary.
//   npx vite-node scripts/znly-495-dashboard-golden.mjs     (LOCAL only)
// The old rows are read exactly as fetchNeeds read them (open / owed / pending discount, NEEDS_COLS), then needsOf(rows, nowMs, today) with a FIXED now; the RPC gets the same now (p_now).
import { execFileSync } from 'node:child_process';
import { supabase } from '../src/lib/supabase.js';
import { setRestrictedReads } from '../src/lib/restrictedReads.js';
import { isRestricted } from '../src/services/dataMasking.js';
import { needsOf, groupNeeds, summarizeWaiting } from '../src/lib/dashboardNeeds.js';

const DB = 'postgresql://postgres:postgres@127.0.0.1:56422/postgres';
const psql = (sql) => execFileSync('psql', [DB, '-Atc', sql], { encoding: 'utf8' }).trim();
const PW = 'qc-local-2026';
const SMOKE = 'b0000000-0000-0000-0000-000000000001';
const SMOKE2 = 'f495ef5b-b8a7-470c-b81a-e022c7b27ead';
const LAZ = 'c9300f29-4e99-481e-8a67-897e4a463858';
const NOW_ISO = '2026-12-05T12:00:00+05:45';
const NOW_MS = Date.parse(NOW_ISO);
const TODAY = '2026-12-05';
const NEEDS_COLS = 'id, booking_number, branch_id, customer_name, date, start_time, end_time, created_at, final_amount, base_amount, discount_amount, discount_reason, status, payment_status, discount_status, service_name_snapshot, booking_therapists(therapist_id), payments(amount), branches(name), requester:users!discount_requested_by(full_name)';

const results = [];
const rec = (n, ok, ev) => { results.push({ n, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} | ${n} | ${ev}`); };
const sortKeys = (v) => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v);
const same = (a, b) => JSON.stringify(sortKeys(a)) === JSON.stringify(sortKeys(b));

async function login(email) {
  await supabase.auth.signOut();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password: PW });
  if (error) throw new Error(`${email}: ${error.message}`);
  const { data: p } = await supabase.from('users').select('id, role, calendar_visibility, can_view_customer_details, can_view_prices').eq('id', data.user.id).single();
  setRestrictedReads(isRestricted(p));
  return p;
}
const slim = (i) => ({ id: i.id, kind: i.kind, since: i.since == null ? null : Number(i.since), wait_min: i.wait_min, amount_paid: i.kind === 'owed' ? Math.round(Number(i.amount_paid) * 100) / 100 : undefined, amount_due: i.kind === 'owed' ? Math.round(Number(i.amount_due) * 100) / 100 : undefined, // to the paisa: JS subtracts floats (4.099999999999909), SQL is exact (4.10)
     branch_name: i.branch_name, status: i.status, date: i.date });
const byId = (a) => [...a].sort((x, y) => String(x.id).localeCompare(String(y.id)));

async function oldNeeds(branchIds) {
  const owedQ = supabase.from('bookings').select(NEEDS_COLS).eq('status', 'Completed').neq('payment_status', 'paid');
  const [open, owed, disc] = await Promise.all([
    supabase.from('bookings').select(NEEDS_COLS).in('branch_id', branchIds).lte('date', TODAY).in('status', ['Pending', 'Confirmed', 'In-Progress']).limit(5000),
    owedQ.in('branch_id', branchIds).lte('date', TODAY).limit(5000),
    supabase.from('bookings').select(NEEDS_COLS).in('branch_id', branchIds).lte('date', TODAY).eq('discount_status', 'pending').limit(5000),
  ]);
  const err = open.error || owed.error || disc.error; if (err) throw err;
  const seen = new Set();
  const rows = [...open.data, ...owed.data, ...disc.data].filter((b) => !seen.has(b.id) && seen.add(b.id)).map((b) => ({ ...b, branch_name: b.branches?.name || '' }));
  return needsOf(rows, NOW_MS, TODAY);
}

// ---- fixtures: every kind + the boundaries (all in the Smoke branch, dates around TODAY = 2026-12-05, NOW = 12:00 Nepal) ----
const F = (n) => `ff000000-0000-0000-0000-${String(700 + n).padStart(12, '0')}`;
const fixtures = [
  // id, number, status, date, start, end, created_at, discount_status, payment_status, final, partial payment, with staff
  [1, 'DISC', 'Pending', TODAY, '15:00', '16:00', '2026-12-05 11:00+05:45', 'pending', 'unpaid', 1000, 0, true],
  [2, 'OWED-PARTIAL', 'Completed', '2026-12-04', '10:00', '11:00', '2026-12-03 10:00+05:45', 'none', 'unpaid', 3000, 1200, true],
  [3, 'COMPLETED-PAID-BY-PAYMENTS', 'Completed', '2026-12-04', '10:00', '11:00', '2026-12-03 10:00+05:45', 'none', 'unpaid', 1000, 1000, true],
  [4, 'NOTCLOSED-1MIN', 'Confirmed', TODAY, '10:30', '11:59', '2026-12-05 08:00+05:45', 'none', 'unpaid', 1000, 0, true],
  [5, 'NOTCLOSED-EXACT', 'Confirmed', TODAY, '10:30', '12:00', '2026-12-05 08:00+05:45', 'none', 'unpaid', 1000, 0, true],
  [6, 'NOTCLOSED-NOT-YET', 'Confirmed', TODAY, '10:30', '12:01', '2026-12-05 08:00+05:45', 'none', 'unpaid', 1000, 0, true],
  [7, 'UNCONF-2H1M', 'Pending', TODAY, '14:00', '15:00', '2026-12-05 09:59+05:45', 'none', 'unpaid', 1000, 0, true],
  [8, 'UNCONF-EXACT-2H', 'Pending', TODAY, '14:00', '15:00', '2026-12-05 10:00+05:45', 'none', 'unpaid', 1000, 0, true],
  [9, 'UNASSIGNED-1300', 'Confirmed', TODAY, '13:00', '14:00', '2026-12-05 11:30+05:45', 'none', 'unpaid', 1000, 0, false],
  [10, 'UNASSIGNED-EXACT-NOW', 'Confirmed', TODAY, '12:00', '13:00', '2026-12-05 11:30+05:45', 'none', 'unpaid', 1000, 0, false],
  [11, 'FUTURE-TOMORROW', 'Pending', '2026-12-06', '10:00', '11:00', '2026-12-01 10:00+05:45', 'none', 'unpaid', 1000, 0, false],
  [12, 'INPROGRESS-YESTERDAY', 'In-Progress', '2026-12-04', '16:00', '17:00', '2026-12-03 10:00+05:45', 'none', 'unpaid', 1000, 0, true],
  [13, 'CANCELLED-IGNORED', 'Cancelled', TODAY, '09:00', '10:00', '2026-12-01 10:00+05:45', 'none', 'unpaid', 1000, 0, false],
  [14, 'DISC-ON-OWED-BOTH', 'Completed', '2026-12-03', '10:00', '11:00', '2026-12-02 10:00+05:45', 'pending', 'unpaid', 2000, 0, true],
];
function addFixtures() {
  const sql = `
    SET session_replication_role = replica;
    CREATE TEMP TABLE t AS SELECT * FROM bookings WHERE branch_id='${SMOKE}' AND status='Completed' LIMIT 1;
    ${fixtures.map(([n, label, st, d, s, e, cr, ds, ps, fin]) => `
      UPDATE t SET id='${F(n)}', therapist_id=NULL, room_id=NULL, start_datetime=('${d} ${s}'::timestamp AT TIME ZONE 'Asia/Kathmandu'), end_datetime=('${d} ${e}'::timestamp AT TIME ZONE 'Asia/Kathmandu'), booking_number='BK-ZZ-N-${label}', status='${st}', date='${d}', start_time='${s}', end_time='${e}', created_at='${cr}', discount_status='${ds}', payment_status='${ps}', final_amount=${fin}, base_amount=${fin}, is_locked=false;
      INSERT INTO bookings SELECT * FROM t;`).join('\n')}
    ${fixtures.filter((f) => f[10] > 0).map(([n, , , , , , , , , , paid]) => `INSERT INTO payments (booking_id, amount, payment_mode, recorded_by) SELECT '${F(n)}', ${paid}, 'cash', (SELECT recorded_by FROM payments WHERE recorded_by IS NOT NULL LIMIT 1);`).join('\n')}
    ${fixtures.filter((f) => f[11]).map(([n]) => `INSERT INTO booking_therapists (booking_id, therapist_id, start_time, end_time) SELECT '${F(n)}', id, NULL, NULL FROM therapists WHERE branch_id='${SMOKE}' LIMIT 1;`).join('\n')}
  `;
  execFileSync('psql', [DB, '-q', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' });
}
const dropFixtures = () => psql(`SET session_replication_role = replica; DELETE FROM payments WHERE booking_id IN (SELECT id FROM bookings WHERE booking_number LIKE 'BK-ZZ-N-%'); DELETE FROM booking_therapists WHERE booking_id IN (SELECT id FROM bookings WHERE booking_number LIKE 'BK-ZZ-N-%'); DELETE FROM audit_logs WHERE record_id::text IN (SELECT id::text FROM bookings WHERE booking_number LIKE 'BK-ZZ-N-%'); DELETE FROM bookings WHERE booking_number LIKE 'BK-ZZ-N-%'`);

async function check(label, email, branchIds, { expectEmpty = false } = {}) {
  await login(email);
  const { data, error } = await supabase.rpc('get_dashboard_screen', { p_branch_ids: branchIds, p_date: TODAY, p_limit: 200, p_now: NOW_ISO });
  if (error) throw new Error(`${label}: ${error.message}`);
  if (expectEmpty) { rec(`${label}: restricted login gets {} needs`, JSON.stringify(data.needs) === '{}', JSON.stringify(data.needs)); return; }
  const items = await oldNeeds(branchIds);
  const kinds = ['discount', 'owed', 'not_closed', 'unconfirmed', 'unassigned'];
  const wantCounts = Object.fromEntries(kinds.map((k) => [k, items.filter((i) => i.kind === k).length]));
  rec(`${label}: counts == needsOf (${items.length} items: ${JSON.stringify(wantCounts)})`, same(data.needs.counts, wantCounts) && data.needs.total === items.length, JSON.stringify(data.needs.counts));
  const got = data.needs.rows; // ZNLY-544 (migration 473): discounts follow the header's rule, checked below, not needsOf's discount kind
  const wantRows = items.filter((i) => ['owed', 'unconfirmed', 'unassigned'].includes(i.kind));
  const { data: me } = await supabase.auth.getUser();
  const { data: mine } = await supabase.from('bookings').select('id').in('branch_id', branchIds).eq('discount_status', 'pending')
    .eq('discount_requested_to', me.user.id).eq('is_locked', false).order('created_at').order('id');
  rec(`${label}: discounts == the header's read (pending, requested to me, not locked, any date), oldest first`, same(data.needs.discounts.map((d) => d.id), (mine || []).map((m) => m.id)), `${data.needs.discounts.length} / ${(mine || []).length}`);
  const capped = kinds.some((k) => ['owed', 'unconfirmed', 'unassigned'].includes(k) && wantCounts[k] > 200);
  rec(`${label}: rows (owed / unconfirmed / unassigned) == needsOf rows: id, kind, since, wait_min, amount_paid, amount_due, branch`, capped || same(byId(got.map(slim)), byId(wantRows.map(slim))), `${got.length} / ${wantRows.length}${capped || same(byId(got.map(slim)), byId(wantRows.map(slim))) ? '' : ' DIFF ' + JSON.stringify(byId(got.map(slim)).find((g, i) => !same(g, byId(wantRows.map(slim))[i]))) + ' vs ' + JSON.stringify(byId(wantRows.map(slim)).find((g, i) => !same(g, byId(got.map(slim))[i])))}`);
  const groups = groupNeeds(items);
  const wantWaiting = summarizeWaiting(groups).map((w) => ({ branch_id: w.branch_id, kind: w.kind, count: w.count, amount: w.amount == null ? null : Math.round(Number(w.amount) * 100) / 100, oldest_date: w.oldest_date, since_ms: w.since == null ? null : Number(w.since), max_wait_min: Math.max(...w.items.map((i) => i.wait_min)) }));
  const gotWaiting = data.needs.waiting.map((w) => ({ branch_id: w.branch_id, kind: w.kind, count: w.count, amount: w.amount == null ? null : Math.round(Number(w.amount) * 100) / 100, oldest_date: w.oldest_date, since_ms: w.since_ms == null ? null : Number(w.since_ms), max_wait_min: w.max_wait_min }));
  const k2 = (a) => [...a].sort((x, y) => (x.branch_id + x.kind).localeCompare(y.branch_id + y.kind));
  rec(`${label}: waiting rows (count, amount, oldest date, since, longest wait) == summarizeWaiting(groupNeeds)`, same(k2(gotWaiting), k2(wantWaiting)), `${gotWaiting.length} rows`);
  const wantBranch = groups.map((g) => ({ branch_id: g.branch_id, total: g.total, counts: g.counts }));
  rec(`${label}: per-branch totals and counts == groupNeeds`, same(byId(data.needs.by_branch.map((b) => ({ id: b.branch_id, total: b.total, counts: b.counts }))), byId(wantBranch.map((b) => ({ id: b.branch_id, total: b.total, counts: b.counts })))), `${data.needs.by_branch.length} branches`);
  const nc = items.filter((i) => i.kind === 'not_closed').map((i) => i.date).sort()[0] || null;
  rec(`${label}: oldest not-closed date == the JS rule`, (data.needs.oldest_not_closed || null) === nc, `${nc}`);
  return data;
}

try {
  addFixtures();
  // the fixture set must hit every kind
  const kindsHit = new Set((await (async () => { await login('admin@smoke.test'); return oldNeeds([SMOKE]); })()).filter((i) => String(i.id).startsWith('ff000000')).map((i) => i.kind));
  rec('fixtures reach every kind (discount, owed, not_closed, unconfirmed, unassigned)', ['discount', 'owed', 'not_closed', 'unconfirmed', 'unassigned'].every((k) => kindsHit.has(k)), [...kindsHit].join(','));
  // boundary expectations straight from the JS rule on the fixtures
  const its = (await oldNeeds([SMOKE])).filter((i) => String(i.id).startsWith('ff000000'));
  const kindOf = (n) => its.find((i) => i.id === F(n))?.kind || null;
  rec('boundaries (JS rule): ended 1 min ago = not_closed, ended exactly now = not_closed, ends in 1 min = none; created 2h01m ago = unconfirmed, exactly 2h = none; starts exactly now = none; tomorrow / cancelled = none; paid-by-payments = none; discount wins over owed',
    kindOf(4) === 'not_closed' && kindOf(5) === 'not_closed' && kindOf(6) === null && kindOf(7) === 'unconfirmed' && kindOf(8) === null && kindOf(9) === 'unassigned' && kindOf(10) === null && kindOf(11) === null && kindOf(13) === null && kindOf(3) === null && kindOf(14) === 'discount' && kindOf(2) === 'owed' && kindOf(1) === 'discount' && kindOf(12) === 'not_closed',
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14].map((n) => `${n}:${kindOf(n)}`).join(' '));
  await check('admin smoke (1 branch)', 'admin@smoke.test', [SMOKE]);
  await check('admin smoke (both branches, Business view)', 'admin@smoke.test', [SMOKE, SMOKE2]);
  await check('manager smoke', 'manager@smoke.test', [SMOKE]);
  await check('admin_viewer smoke', 'viewer@smoke.test', [SMOKE]);
  await check('admin big tenant (Lazimpat)', 'admin@samis-import-qc.test', [LAZ]);
  // restricted login (staff@samis: own-only + hidden details + hidden prices): nothing
  await check('restricted (staff@samis)', 'staff@samis.test', ['352de17a-4a18-459d-8262-607426049f65'], { expectEmpty: true });
  // cross-org: a samis-qc admin asking for the Smoke branch sees nothing
  await login('admin@samis.test');
  const x = await supabase.rpc('get_dashboard_screen', { p_branch_ids: [SMOKE], p_date: TODAY, p_now: NOW_ISO });
  rec('cross-org: another org\'s branch -> total 0, no rows, no error', !x.error && x.data.needs.total === 0 && x.data.needs.rows.length === 0, x.error ? x.error.message : `total ${x.data.needs.total}`);
} finally {
  dropFixtures();
}
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} passed`);
process.exit(bad.length ? 1 : 0);
