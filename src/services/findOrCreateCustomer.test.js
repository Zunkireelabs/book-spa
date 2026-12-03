import { describe, it, expect, vi, beforeEach } from 'vitest';

// api.js creates a live Supabase client at import time, so mock it (same pattern as splitPaymentApi.test.js).
const rows = { byEmail: [], byPhone: null };
const updates = [];
const inserts = [];
const chain = () => {
  const q = { _filter: null };
  q.select = () => q;
  q.eq = (col) => { if (col === 'phone' || col === 'email') q._filter = col; return q; };
  q.limit = () => q;
  q.maybeSingle = async () => ({ data: q._filter === 'phone' ? rows.byPhone : null, error: null });
  q.update = (v) => { updates.push(v); return q; };
  q.insert = (v) => { inserts.push(v); q._ins = true; return q; };
  q.single = async () => ({ data: { id: 'new1' }, error: null });
  q.then = (res, rej) => Promise.resolve({ data: q._filter === 'email' ? rows.byEmail : [], error: null }).then(res, rej);
  return q;
};
vi.mock('lib/supabase', () => ({
  supabase: { auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }), getSession: async () => ({ data: { session: { user: { id: 'u1' }, access_token: 't' } } }) }, from: () => chain(), rpc: async () => ({ data: null, error: null }) },
  supabaseCustomer: {}, supabasePlatform: {},
}));
const { findOrCreateCustomer } = await import('./api');
const input = { orgId: 'o1', branchId: 'b1', fullName: 'Maya Lama', phone: '', email: 'dup@x.com' };
beforeEach(() => { rows.byEmail = []; rows.byPhone = null; updates.length = 0; inserts.length = 0; });

describe('findOrCreateCustomer: duplicate emails', () => {
  it('an email on MORE than one customer links and updates nobody', async () => {
    rows.byEmail = [{ id: 'c1', full_name: 'A', email: 'dup@x.com' }, { id: 'c2', full_name: 'B', email: 'dup@x.com' }];
    const res = await findOrCreateCustomer(input);
    expect(res.error.code).toBe('AMBIGUOUS_EMAIL');
    expect(res.data).toBeNull();
    expect(updates).toHaveLength(0);
    expect(inserts).toHaveLength(0);
  });
  it('an email on exactly one customer still resolves to them', async () => {
    rows.byEmail = [{ id: 'c1', full_name: 'A', phone: '+9779800000000', email: 'dup@x.com' }];
    const res = await findOrCreateCustomer(input);
    expect(res.data).toEqual({ customerId: 'c1', isNew: false });
  });
});
