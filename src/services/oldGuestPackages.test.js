import { describe, it, expect, vi, beforeEach } from 'vitest';

// api.js creates a live Supabase client at import time, so mock it (same pattern as splitPaymentApi.test.js).
// ZNLY-463 must not break old guest packages: customer_id NULL, the phone in guest_info.
const calls = [];
const rows = {
  package_balances: [{ package_id: 'pk1', service_id: 's1', customer_id: null, guest_name: 'Old Guest', guest_info: '+9779841234523', sessions_total: 5, sessions_used: 1, sessions_remaining: 4, status: 'active', expiry_date: '2027-01-01' }],
  packages: [{ id: 'pk1', package_type_id: 't1', package_code: null, issued_date: '2026-01-01', paid_amount: 10000, package_type: { name: '5 sessions' } }],
};
const chain = (table) => {
  const q = {};
  for (const m of ['select', 'not', 'in', 'order', 'limit']) q[m] = () => q;
  q.eq = (c, v) => { calls.push([table, 'eq', c, v]); return q; };
  q.or = (f) => { calls.push([table, 'or', f]); return q; };
  q.then = (res, rej) => Promise.resolve({ data: rows[table] || [], error: null }).then(res, rej);
  return q;
};
vi.mock('lib/supabase', () => ({
  supabase: { auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }), getSession: async () => ({ data: { session: { user: { id: 'u1' }, access_token: 't' } } }) }, from: (t) => chain(t), rpc: async () => ({ data: null, error: null }) },
  supabaseCustomer: {}, supabasePlatform: {},
}));
const { getActivePackagesForCustomer } = await import('./api');
beforeEach(() => { calls.length = 0; });

describe('old guest packages (customer_id NULL) keep working after ZNLY-463', () => {
  it('are found at checkout by the phone alone, as before', async () => {
    const { data } = await getActivePackagesForCustomer(null, '+9779841234523', 's1');
    expect(calls).toContainEqual(['package_balances', 'eq', 'guest_info', '+9779841234523']);
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({ packageId: 'pk1', customerId: null, guestName: 'Old Guest', sessionsRemaining: 4 });
  });
  it('are still found when the booking has a customer: customer_id OR the phone in guest_info', async () => {
    const { data } = await getActivePackagesForCustomer('c1', '+9779841234523', 's1');
    expect(calls).toContainEqual(['package_balances', 'or', 'customer_id.eq.c1,guest_info.eq.+9779841234523']);
    expect(data).toHaveLength(1);
  });
  it('a package sold on a profile is found by customer_id alone', async () => {
    await getActivePackagesForCustomer('c1', null, 's1');
    expect(calls).toContainEqual(['package_balances', 'eq', 'customer_id', 'c1']);
  });
});
