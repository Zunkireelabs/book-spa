import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  fetchHomePayrollBookings, computeProductCommissionBase, getReferralsReport, getRiskIndicators,
  getTherapistPerformance, getRevenueForPeriod, OVERALL_BRANCH_ID,
} from './api';
import { supabase } from '../lib/supabase';

// ZNLY-766: PostgREST cuts a reply at 1,000 rows without an error. Each money/report read below must come back complete for
// 1,000 / 1,200 / 2,500 rows, throw (not return a short list) on an error, and use the head count where it only counts.

const rowsOf = (n, make = (i) => ({ id: i })) => Array.from({ length: n }, (_, i) => make(i));
const SIZES = [1000, 1200, 2500];
const BRANCH = '11111111-1111-4111-8111-111111111111';

// A query builder that honours .range() the way PostgREST does (and caps an un-ranged read at 1,000 rows).
function fakeTable(rows, { error = null, log = [] } = {}) {
  const ops = { order: [], head: false, select: null };
  const q = {
    select(cols, opts) { ops.select = cols; ops.head = !!opts?.head; ops.opts = opts; return q; },
    eq: () => q, neq: () => q, gte: () => q, lte: () => q, lt: () => q, in: () => q, not: () => q, is: () => q,
    order(col) { ops.order.push(col); return q; },
    single: async () => ({ data: rows[0], error: null }),
    range(from, to) {
      log.push({ from, to, ops });
      if (error) return Promise.resolve({ data: null, error });
      return Promise.resolve({ data: rows.slice(from, to + 1), error: null, count: ops.opts?.count ? rows.length : null });
    },
    then(res, rej) { // awaited without .range(): head count, or an un-paged read (capped at 1,000 like the server)
      const r = error ? { data: null, error } : ops.head ? { data: null, error: null, count: rows.length } : { data: rows.slice(0, 1000), error: null };
      return Promise.resolve(r).then(res, rej);
    },
  };
  return q;
}

let tables;
const mockTables = (map) => { tables = map; };
beforeEach(() => {
  vi.spyOn(supabase, 'from').mockImplementation((t) => (tables[t] ? fakeTable(...[].concat(tables[t])) : fakeTable([])));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('fetchHomePayrollBookings', () => {
  it.each(SIZES)('Overall: %i rows come back complete, ordered by id', async (n) => {
    const log = [];
    mockTables({ bookings: [rowsOf(n), { log }] });
    const rows = await fetchHomePayrollBookings({ branchId: OVERALL_BRANCH_ID, firstDay: '2026-11-01', lastDay: '2026-11-30' });
    expect(rows).toHaveLength(n);
    expect(log[0].ops.order).toEqual(['id']);
  });

  it('Overall: an error throws', async () => {
    mockTables({ bookings: [[], { error: { message: 'boom' } }] });
    await expect(fetchHomePayrollBookings({ branchId: OVERALL_BRANCH_ID, firstDay: '2026-11-01', lastDay: '2026-11-30' })).rejects.toMatchObject({ message: 'boom' });
  });

  // 2,520 rows over 30 days (84 a day): the 14-day chunks are cut at 1,000, so they must halve until every chunk is whole.
  it.each([[30, 20], [30, 84]])('RPC: %i days x %i rows a day come back complete', async (days, perDay) => {
    const all = [];
    for (let d = 1; d <= days; d++) for (let k = 0; k < perDay; k++) all.push({ day: `2026-11-${String(d).padStart(2, '0')}`, k });
    vi.spyOn(supabase, 'rpc').mockImplementation(async (_n, { p_from, p_to }) => ({
      data: all.filter((r) => r.day >= p_from && r.day <= p_to).slice(0, 1000), error: null,
    }));
    const rows = await fetchHomePayrollBookings({ branchId: BRANCH, firstDay: '2026-11-01', lastDay: '2026-11-30' });
    expect(rows).toHaveLength(all.length);
  });

  it('RPC: one day at the cap throws instead of returning a short list', async () => {
    vi.spyOn(supabase, 'rpc').mockResolvedValue({ data: rowsOf(1000), error: null });
    await expect(fetchHomePayrollBookings({ branchId: BRANCH, firstDay: '2026-11-01', lastDay: '2026-11-02' })).rejects.toThrow(/cap/);
  });

  it('RPC: an error throws', async () => {
    vi.spyOn(supabase, 'rpc').mockResolvedValue({ data: null, error: { message: 'nope' } });
    await expect(fetchHomePayrollBookings({ branchId: BRANCH, firstDay: '2026-11-01', lastDay: '2026-11-30' })).rejects.toMatchObject({ message: 'nope' });
  });
});

describe('computeProductCommissionBase (Overall product_sales reads)', () => {
  const sale = (i) => ({ id: i, sold_by_therapist_id: 't1', total_amount: 1, products: { earns_commission: true } });
  it.each(SIZES)('earned read: %i sales are all summed', async (n) => {
    const log = [];
    mockTables({ product_sales: [rowsOf(n, sale), { log }] });
    const out = await computeProductCommissionBase({ branchId: OVERALL_BRANCH_ID, periodMonth: '2026-11', therapistIds: ['t1'] });
    expect(out.earned.t1).toBe(n);
    expect(log[0].ops.order).toEqual(['id']);
  });

  it('an error throws', async () => {
    mockTables({ product_sales: [[], { error: { message: 'boom' } }] });
    await expect(computeProductCommissionBase({ branchId: OVERALL_BRANCH_ID, periodMonth: '2026-11', therapistIds: ['t1'] })).rejects.toMatchObject({ message: 'boom' });
  });
});

describe('getReferralsReport', () => {
  const ref = (i) => ({ id: i, booking_number: `B${i}`, customer_name: 'c', date: '2026-11-01', final_amount: 100, referred_by: 'Ann',
    referral_commission_type: 'fixed', referral_commission_value: 1, service_name_snapshot: 's' });
  it.each(SIZES)('%i referred bookings are all counted', async (n) => {
    const log = [];
    mockTables({ bookings: [rowsOf(n, ref), { log }] });
    const { data, error } = await getReferralsReport({ branchId: BRANCH, from: '2026-01-01', to: '2026-12-31' });
    expect(error).toBeNull();
    expect(data[0].bookingCount).toBe(n);
    expect(log[0].ops.order).toEqual(['id']);
  });

  it('an error comes back as error, not a short report', async () => {
    mockTables({ bookings: [[], { error: { message: 'boom' } }] });
    const { data, error } = await getReferralsReport({ branchId: BRANCH });
    expect(data).toBeNull();
    expect(error.message).toBe('boom');
  });
});

describe('getRiskIndicators', () => {
  const b = (i) => ({ id: i, final_amount: 1, status: 'Completed', base_amount: 1, discount_amount: 0, customer_phone: `p${i}`, date: '2026-01-01' });
  it.each(SIZES)('unpaid count is exact with %i rows, every read paged by id', async (n) => {
    const log = [];
    mockTables({ bookings: [rowsOf(n, b), { log }] });
    const { data, error } = await getRiskIndicators({ branchId: BRANCH, date: '2026-12-15' });
    expect(error).toBeNull();
    expect(data.unpaidRisk.unpaidCount).toBe(n);
    // 5 reads x ceil(n/1000) pages, each ordered by id
    expect(log.length).toBe(5 * Math.ceil(n / 1000));
    expect(log.every((l) => l.ops.order.join() === 'id')).toBe(true);
  });

  it('an error comes back as error', async () => {
    mockTables({ bookings: [[], { error: { message: 'boom' } }] });
    const { data, error } = await getRiskIndicators({ branchId: BRANCH, date: '2026-12-15' });
    expect(data).toBeNull();
    expect(error.message).toBe('boom');
  });
});

describe('getTherapistPerformance', () => {
  const bk = (i) => ({ id: i, therapist_id: 't1', date: '2026-11-01', status: 'Completed', payment_status: 'paid', final_amount: 1, service_duration_snapshot: 60 });
  const base = { therapists: [[{ id: 't1', name: 'T', gender: 'f', specialties: [] }]], branches: [[{ open_time: '09:00:00', close_time: '18:00:00' }]] };
  it.each(SIZES)('%i bookings are all counted; attendance orders by its unique key', async (n) => {
    const log = [];
    const alog = [];
    mockTables({ ...base, bookings: [rowsOf(n, bk), { log }], therapist_attendance: [rowsOf(n, (i) => ({ id: i, therapist_id: 't1', date: '2026-11-01', status: 'Present' })), { log: alog }] });
    const { data, error } = await getTherapistPerformance({ branchId: BRANCH, fromDate: '2026-11-01', toDate: '2026-11-30' });
    expect(error).toBeNull();
    expect(data.therapists[0].paidRevenue).toBe(n);
    expect(log[0].ops.order).toEqual(['id']);
    expect(alog[0].ops.order).toEqual(['therapist_id', 'date']);
  });

  it('a bookings error comes back as error', async () => {
    mockTables({ ...base, bookings: [[], { error: { message: 'boom' } }] });
    const { data, error } = await getTherapistPerformance({ branchId: BRANCH, fromDate: '2026-11-01', toDate: '2026-11-30' });
    expect(data).toBeNull();
    expect(error.message).toBe('boom');
  });

  // Existing behaviour, kept on purpose and reported as a finding: an attendance error is non-fatal (attendance counts as empty).
  it('an attendance error stays non-fatal', async () => {
    mockTables({ ...base, bookings: [rowsOf(5, bk)], therapist_attendance: [[], { error: { message: 'att' } }] });
    const { error } = await getTherapistPerformance({ branchId: BRANCH, fromDate: '2026-11-01', toDate: '2026-11-30' });
    expect(error).toBeNull();
  });
});

describe('computeRevenueForRange paid count (via getRevenueForPeriod)', () => {
  // The per-day live summary after the count needs a signed-in user and many tables, so it is not faked here: this test only proves the
  // paid-bookings read is a head count (no rows, `count` used) and no longer a `select('date')` list cut at 1,000.
  it('asks the server for a head count of ids, not a list of dates', async () => {
    const selects = [];
    vi.spyOn(supabase, 'from').mockImplementation((t) => {
      const q = fakeTable(t === 'bookings' ? rowsOf(1200) : []);
      const sel = q.select;
      q.select = (c, o) => { if (t === 'bookings') selects.push([c, !!o?.head, o?.count]); return sel(c, o); };
      return q;
    });
    await getRevenueForPeriod({ branchId: OVERALL_BRANCH_ID, from: '2026-11-01', to: '2026-11-01' });
    expect(selects[0]).toEqual(['id', true, 'exact']);
    expect(selects.some(([c]) => c === 'date')).toBe(false);
  });
});
