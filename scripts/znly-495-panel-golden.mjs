// ZNLY-495 step 9 golden test: the booking panel's data through get_booking_panel (+ the shared row helpers) == the OLD per-section readers, per role, through the REAL app code.
//   npx vite-node scripts/znly-495-panel-golden.mjs     (LOCAL only)
// For each login it signs in on the app's own supabase client (restricted logins read through the *_safe views exactly as in the browser), picks a spread of bookings (paid, refunded,
// visits with several rows, groups, product sales, membership, invoice, earlier dues, walk-ins) and compares, for the org rule OFF and ON (multi_service_bookings):
//   block rows / related unpaid / siblings / earlier-balance summary (the money) / creator / referral / product sales / first-visit flag / membership / member-discount context / invoice yes-no.
// A referral fixture is inserted for the run and deleted in `finally`; the three restricted kinds are made by flipping ONE flag on three smoke logins and restored in `finally`.
import { execFileSync } from 'node:child_process';
import { supabase } from '../src/lib/supabase.js';
import { setRestrictedReads } from '../src/lib/restrictedReads.js';
import { isRestricted } from '../src/services/dataMasking.js';
let restrictedNow = false; // the signed-in login is restricted: the panel never shows (or read) the birthday line for it
import {
  getBookingPanel, fetchBookingServices, getCustomerOutstandingBalance, fetchBookingCreator, fetchCustomerReferralForBooking, fetchBookingProductSales,
  getCustomerFirstBookingFlag, fetchBookingById, fetchCustomerDateOfBirth, fetchAuditLogs, fetchMembershipForBooking, fetchMemberDiscountContext, fetchInvoiceByBookingId,
} from '../src/services/api.js';
import { relatedFetchers } from '../src/utils/visitGate.js';
import { invalidateSharedReads as inv } from '../src/lib/sharedRead.js';

const DB = 'postgresql://postgres:postgres@127.0.0.1:56422/postgres';
const psql = (sql) => execFileSync('psql', [DB, '-Atc', sql], { encoding: 'utf8' }).trim();
const PW = 'qc-local-2026';
const SMOKE = 'b0000000-0000-0000-0000-000000000001';

const SORT_ARR = new Set(['payments', 'payment_refunds', 'booking_therapists', 'product_sale_payments']);
const norm = (v, k) => {
  if (Array.isArray(v)) { const a = v.map((x) => norm(x)); return SORT_ARR.has(k) ? a.map((x) => JSON.stringify(x)).sort() : a; }
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((kk) => [kk, norm(v[kk], kk)]));
  return v;
};
const same = (a, b) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));
const results = [];
const rec = (n, ok, ev) => { results.push({ n, ok }); console.log(`${ok ? 'PASS' : 'FAIL'} | ${n} | ${ev}`); };

async function login(email) {
  await supabase.auth.signOut();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password: PW });
  if (error) throw new Error(`${email}: ${error.message}`);
  const { data: p } = await supabase.from('users').select('id, role, calendar_visibility, can_view_customer_details, can_view_prices').eq('id', data.user.id).single();
  restrictedNow = isRestricted(p);
  setRestrictedReads(restrictedNow);
  return p;
}

const REF_ID = 'ff000000-0000-0000-0000-000000000901';
let refFixture = false;
let dobFixture = null;
const spread = () => psql(`
  with pick as (
    (select id from bookings where branch_id = '${SMOKE}' and payment_status = 'paid' order by date desc, id limit 8)
    union (select b.id from bookings b join payment_refunds r on r.booking_id = b.id where b.branch_id = '${SMOKE}' limit 3)
    union (select b.id from bookings b join product_sales ps on ps.booking_id = b.id where b.branch_id = '${SMOKE}' limit 4)
    union (select id from bookings where branch_id = '${SMOKE}' and visit_id in (select visit_id from bookings where visit_id is not null group by 1 having count(*) > 1) limit 4)
    union (select id from bookings where branch_id = '${SMOKE}' and booking_group_id is not null order by date desc limit 5)
    union (select id from bookings where branch_id = '${SMOKE}' and customer_id is null order by date desc limit 3)
    union (select b.id from bookings b join memberships m on m.customer_id = b.customer_id where b.branch_id = '${SMOKE}' limit 3)
    union (select b.id from bookings b join invoices i on i.booking_id = b.id where b.branch_id = '${SMOKE}' limit 2)
    union (select id from bookings where branch_id = '${SMOKE}' and status in ('Completed','In-Progress') and payment_status <> 'paid' order by date desc limit 6)
    union (select id from bookings where branch_id = '${SMOKE}' and booking_number like 'QC487-B%' limit 3)
    union (select id from bookings where branch_id = '${SMOKE}' and status = 'Cancelled' limit 2)
  ) select string_agg(id::text, ',') from pick`).split(',').filter(Boolean);

const asBooking = (r) => ({
  bookingId: r.id, customerId: r.customer_id, customerPhone: r.customer_phone, customerName: r.customer_name, date: r.date, startTime: r.start_time,
  bookingGroupId: r.booking_group_id, visitId: r.visit_id, isWalkIn: r.is_walk_in, paymentStatus: r.payment_status,
});

async function checkOne(label, ids) {
  let n = 0; const bad = [];
  for (const id of ids) {
    const { data: r } = await supabase.from('bookings').select('id, customer_id, customer_phone, customer_name, date, start_time, booking_group_id, visit_id, is_walk_in, payment_status').eq('id', id).maybeSingle();
    if (!r) continue; // not visible to this login (own-only)
    const b = asBooking(r);
    for (const multi of [false, true]) {
      inv();
      const got = await getBookingPanel({ booking: b, multi, branchId: SMOKE, fresh: true });
      if (got.error || !got.data) { bad.push(`${id} multi=${multi}: panel ${got.error?.message || 'null'}`); continue; }
      const p = got.data;
      const f = relatedFetchers(multi);
      const key = b.customerId || b.customerPhone;
      const [block, related, sib, due, creator, referral, sales, first, mem, ctx, inv_] = await Promise.all([
        fetchBookingServices({ visitId: b.visitId, customerId: b.customerId, bookingId: b.bookingId }),
        f.related(b), f.siblings(b),
        key ? getCustomerOutstandingBalance({ customerPhone: b.customerPhone, customerId: b.customerId, branchId: SMOKE, excludeBookingId: b.bookingId }) : Promise.resolve({ data: { bookings: [] } }),
        fetchBookingCreator(b.bookingId), fetchCustomerReferralForBooking(b.bookingId), fetchBookingProductSales({ bookingId: b.bookingId }),
        getCustomerFirstBookingFlag(b.customerId, b.bookingId, b.date, b.startTime, b.isWalkIn),
        fetchMembershipForBooking(b.bookingId), fetchMemberDiscountContext([b.bookingId]),
        b.paymentStatus === 'paid' ? fetchInvoiceByBookingId(b.bookingId) : Promise.resolve({ data: null }),
      ]);
      const oldRow = await fetchBookingById(b.bookingId);
      // ZNLY-530 (migration 468): the birthday chip's date == what BookingCustomerLine read itself ('' when none, never for a restricted login)
      const oldDob = restrictedNow || !b.customerId ? '' : ((await fetchCustomerDateOfBirth(b.customerId)).data || '');
      const payIds = (oldRow.data?.payments || []).map((x) => x.id).filter(Boolean);
      const hist = (await Promise.all([fetchAuditLogs({ tableName: 'bookings', recordId: b.bookingId, limit: 30 }), ...payIds.map((pid) => fetchAuditLogs({ tableName: 'payments', recordId: pid, limit: 10 }))])).flatMap((x) => x.data || []);
      const byChanged = (a) => [...a].sort((x, y) => String(y.changed_at).localeCompare(String(x.changed_at)) || String(x.id).localeCompare(String(y.id)));
      const cmp = [
        ['booking row (fetchBookingById)', oldRow.data, p.bookingRow], ['history', byChanged(hist), byChanged(p.history)],
        ['block', block.data, p.block], ['related', related.data, p.related], ['siblings', sib.data, p.siblings],
        ['due (money)', due.data, key ? p.due : { ...p.due }], ['creator', creator.data, p.creator], ['referral', referral.data, p.referral],
        ['product sales', sales.data, p.productSales], ['first visit', first.data?.isFirstBooking, p.isFirstBooking], ['membership', mem.data, p.membership],
        ['member ctx', ctx.data?.[b.bookingId] || null, p.memberCtx[b.bookingId] || null], ['invoice', b.paymentStatus === 'paid' ? !!inv_.data : false, b.paymentStatus === 'paid' ? p.hasInvoice : false],
        ['date of birth', oldDob, restrictedNow ? p.customerDob || '' : p.customerDob],
      ];
      // ZNLY-530: a no-details login sees masked names ("First L."), so the old name + date reader matched OTHER customers whose names mask alike (it leaked).
      // For a booking with a customer the panel's rule is the right one: every related / sibling row is this booking's customer. Asserted here instead of compared.
      const ownCustomerOnly = label === 'no-details' && b.customerId;
      if (ownCustomerOnly) {
        for (const [name, rows] of [['related', p.related], ['siblings', p.siblings]]) {
          const ids = (rows || []).map((x) => x.id);
          const other = ids.length ? +psql(`select count(*) from bookings where id in (${ids.map((x) => `'${x}'`).join(',')}) and customer_id is distinct from '${b.customerId}'`) : 0;
          if (other) bad.push(`${id} multi=${multi}: ${name}: ${other} row(s) of another customer`);
        }
      }
      // ZNLY-538: no customer and no group (rule OFF): nothing to match on but the masked name, so the panel returns none (fail closed). Asserted, not compared.
      const noneForGuess = label === 'no-details' && !b.customerId && !b.bookingGroupId && !multi;
      if (noneForGuess && (p.related.length || p.siblings.length)) bad.push(`${id} multi=${multi}: a customer-less booking got ${p.related.length} related / ${p.siblings.length} siblings`);
      for (const [name, o, nw] of cmp) {
        if ((ownCustomerOnly || noneForGuess) && (name === 'related' || name === 'siblings')) continue;
        // the due summary of a booking with no key: the old caller used { bookings: [] }; only `.bookings` is read there
        const a = name === 'due (money)' && !key ? o.bookings : o, c = name === 'due (money)' && !key ? nw.bookings : nw;
        if (!same(a, c)) bad.push(`${id} multi=${multi}: ${name}\n   old ${JSON.stringify(norm(a)).slice(0, 300)}\n   new ${JSON.stringify(norm(c)).slice(0, 300)}`);
      }
      n += 1;
    }
  }
  rec(`${label}: ${ids.length} bookings x rule OFF/ON, every section == old readers (${n} panels)`, bad.length === 0 && n > 0, bad.length ? `\n${bad.slice(0, 6).join('\n')}` : 'identical');
}

const flags = { 'staff@smoke.test': ['own', true, true], 'off@smoke.test': ['all', true, false], 'restricted@smoke.test': ['all', false, true] };
const original = Object.fromEntries(Object.keys(flags).map((e) => [e, psql(`select calendar_visibility||','||can_view_prices::text||','||can_view_customer_details::text from users where email='${e}'`)]));
const setFlags = (e, [cv, pr, dt]) => psql(`update users set calendar_visibility='${cv}', can_view_prices=${pr}, can_view_customer_details=${dt} where email='${e}'`);
try {
  for (const [e, v] of Object.entries(flags)) setFlags(e, v);
  const ids = spread();
  // a referral on a booking whose customer has a referrer: reuse two customers
  const refRow = psql(`select b.id||'|'||b.customer_id||'|'||(select id from customers c where c.id <> b.customer_id and c.org_id = (select org_id from customers where id = b.customer_id) limit 1) from bookings b where b.branch_id='${SMOKE}' and b.customer_id is not null limit 1`).split('|');
  psql(`insert into customer_referrals (id, org_id, booking_id, referred_customer_id, referring_customer_id, reward_type, reward_status, requested_reward_amount)
        select '${REF_ID}', (select org_id from customers where id = b.customer_id), b.id, b.customer_id, '${refRow[2]}', 'wallet', 'pending', 150 from bookings b where b.id = '${refRow[0]}'`);
  refFixture = true;
  ids.push(refRow[0]);
  // ZNLY-530: that customer gets a date of birth for the run (no smoke customer has one), restored in `finally`
  dobFixture = { id: refRow[1], was: psql(`select coalesce(date_of_birth::text, 'null') from customers where id = '${refRow[1]}'`) };
  psql(`update customers set date_of_birth = '1990-12-09' where id = '${refRow[1]}'`);
  console.log(`${ids.length} bookings in the spread`);
  for (const [label, email] of [['admin', 'admin@smoke.test'], ['manager', 'manager@smoke.test'], ['staff own-only', 'staff@smoke.test'], ['no-details', 'off@smoke.test'], ['no-prices', 'restricted@smoke.test']]) {
    await login(email);
    await checkOne(label, ids);
  }
  await login('admin@samis.test');
  const x = await getBookingPanel({ booking: { bookingId: ids[0] }, multi: false, branchId: SMOKE, fresh: true });
  rec('cross-org: another org\'s booking id returns nothing (null, no error)', !x.error && x.data === null, x.error?.message || 'null');
} finally {
  if (refFixture) psql(`delete from customer_referrals where id = '${REF_ID}'`);
  if (dobFixture) psql(`update customers set date_of_birth = ${dobFixture.was === 'null' ? 'null' : `'${dobFixture.was}'`} where id = '${dobFixture.id}'`);
  for (const [e, v] of Object.entries(original)) { const [cv, pr, dt] = v.split(','); psql(`update users set calendar_visibility='${cv}', can_view_prices=${pr === 'true'}, can_view_customer_details=${dt === 'true'} where email='${e}'`); }
  console.log('flags restored:', Object.keys(original).map((e) => psql(`select '${e} '||calendar_visibility||','||can_view_prices||','||can_view_customer_details from users where email='${e}'`)).join(' | '));
}
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} passed`);
process.exit(bad.length ? 1 : 0);
