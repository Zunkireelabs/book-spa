import { describe, it, expect, vi, beforeEach } from 'vitest';

// api.js creates a live Supabase client at import time, so mock it (same pattern as oldGuestPackages.test.js). This one applies eq / in filters.
let rows = {};
const rpcs = [];
const chain = (table) => {
  let list = rows[table] || [];
  const q = {};
  for (const m of ['select', 'not', 'or', 'order', 'limit', 'gte', 'lte']) q[m] = () => q;
  q.eq = (c, v) => { list = list.filter((r) => r[c] === v); return q; };
  q.in = (c, v) => { list = list.filter((r) => v.includes(r[c])); return q; };
  q.single = async () => ({ data: list[0] || null, error: null }); q.maybeSingle = q.single;
  q.then = (res, rej) => Promise.resolve({ data: list, error: null }).then(res, rej);
  return q;
};
vi.mock('lib/supabase', () => ({
  supabase: { auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }), getSession: async () => ({ data: { session: { user: { id: 'u1' }, access_token: 't' } } }) }, from: (t) => chain(t),
    rpc: async (name, args) => { rpcs.push([name, args]); return { data: null, error: null }; } },
  supabaseCustomer: {}, supabasePlatform: {},
}));
const { getActivePackagesForCustomer, fetchPackageTypes, fetchPackPayments, fetchPackDue, fetchPackages, fetchPackage, bookClassSpot, joinCourse, leaveCourse } = await import('./api');
beforeEach(() => { rows = {}; rpcs.length = 0; });

describe('class packs', () => {
  it('never appear in the normal checkout: they have no service_id', async () => {
    rows.package_balances = [{ package_id: 'pack', service_id: null, customer_id: 'c1', status: 'unused' }, { package_id: 'one', service_id: 's1', customer_id: 'c1', status: 'unused' }];
    rows.packages = [{ id: 'pack' }, { id: 'one' }];
    expect((await getActivePackagesForCustomer('c1', null, 's1')).data.map((p) => p.packageId)).toEqual(['one']);
  });
  it('list the names of their classes; other packages are untouched', async () => {
    rows.services = [{ id: 's2', name: 'Yoga' }, { id: 's3', name: 'Spin' }];
    rows.package_types = [{ id: 'a', is_active: true, service_ids: ['s2', 's3'], service: null }, { id: 'b', is_active: true, service_ids: null, service: { id: 's1', name: 'Massage' } }];
    expect((await fetchPackageTypes()).data.map((t) => t.service.name)).toEqual(['Spin, Yoga', 'Massage']);
  });
  it('a full course is in no list of packs, also when inactive ones are shown', async () => {
    rows.package_types = [{ id: 'a', is_active: true, service_ids: null }, { id: 'k', is_active: true, is_course: true, service_ids: ['s2'] }, { id: 'k2', is_active: false, is_course: true, service_ids: ['s2'] }];
    expect((await fetchPackageTypes({ includeInactive: true })).data.map((t) => t.id)).toEqual(['a']);
  });
  it('joining a course sends the class it was sold from and the payment', async () => {
    await joinCourse({ courseId: 'k', sessionId: 'c', who: { customerId: 'c1' }, requestId: 'r', price: 5000, paid: 0, tenders: null, dueHolder: 'Hari' });
    expect(rpcs[0]).toEqual(['course_enrol', { p_course: 'k', p_customer: 'c1', p_name: null, p_phone: null, p_email: null, p_gender: null, p_price: 5000, p_paid: 0, p_tenders: null, p_due_holder_name: 'Hari', p_request_id: 'r', p_session: 'c' }]);
  });
  it('payments come from the rows, or from the sale when there are none', async () => {
    const pkg = { id: 'pk', paidAmount: 3500, paymentMethod: 'Card', createdAt: '2026-12-01T00:00:00Z', issuedByName: 'Mina' };
    expect((await fetchPackPayments(pkg)).data).toEqual([{ id: 'pk', mode: 'Card', amount: 3500, at: '2026-12-01T00:00:00Z', by: 'Mina' }]);
    expect((await fetchPackPayments({ ...pkg, paidAmount: 0 })).data).toEqual([]);
    rows.package_payments = [{ id: 'x', package_id: 'pk', amount: '500.00', payment_mode: 'Cash', recorded_by: 'u2', created_at: '2026-12-05T00:00:00Z' }];
    rows.users = [{ id: 'u2', full_name: 'Ravi' }];
    expect((await fetchPackPayments(pkg)).data).toEqual([{ id: 'x', mode: 'Cash', amount: 500, at: '2026-12-05T00:00:00Z', by: 'Ravi' }]);
  });
  it('what is owed on packs is price minus paid, never below 0; private packs count too', async () => {
    rows.packages = [{ customer_id: 'c1', service_ids: ['s2'], final_amount: '7000', paid_amount: '3000' }, { customer_id: 'c1', service_id: 's1', service_ids: null, final_amount: '2500', paid_amount: '2000' }, { customer_id: 'c1', final_amount: null, paid_amount: '900' }, { customer_id: 'c2', final_amount: '9000', paid_amount: '0' }];
    expect((await fetchPackDue('c1')).data).toBe(4500);
  });
  it('what was cleared is not owed anywhere; without it nothing changes', async () => {
    const sale = { customer_id: 'c1', final_amount: '6000', paid_amount: '4500' };
    rows.packages = [{ ...sale, id: 'a', due_cleared: '1500.00' }, { ...sale, id: 'b', due_cleared: '0' }, { ...sale, id: 'c' }, { id: 'd', customer_id: 'c1', final_amount: null, paid_amount: '900' }];
    expect((await fetchPackDue('c1')).data).toBe(3000);
    expect((await fetchPackages('c1')).data.map((p) => [p.id, p.dueAmount, p.dueCleared])).toEqual([['a', 0, 1500], ['b', 1500, 0], ['c', 1500, 0], ['d', 0, 0]]);
    expect((await fetchPackage('a')).data).toMatchObject({ finalAmount: 6000, paidAmount: 4500, dueAmount: 0, dueCleared: 1500 });
  });
  it('leaving a course clears only when asked', async () => {
    await leaveCourse('pk'); await leaveCourse('pk', true);
    expect(rpcs).toEqual([['course_leave', { p_package: 'pk', p_clear_due: false }], ['course_leave', { p_package: 'pk', p_clear_due: true }]]);
  });
  it('a booking sends its pack', async () => {
    await bookClassSpot({ sessionId: 'c', who: { customerId: 'c1' }, requestId: 'r', packageId: 'pk' });
    expect(rpcs[0]).toEqual(['class_book', expect.objectContaining({ p_package: 'pk', p_customer: 'c1', p_walk_in: false })]);
  });
});
