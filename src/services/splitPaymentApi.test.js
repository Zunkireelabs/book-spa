import { describe, it, expect, vi, beforeEach } from 'vitest';

// api.js creates a live Supabase client at import time, so mock it (same pattern as membershipBackdateDayLock.test.js).
// `rpc` records every call; `from(table)` returns a chainable that resolves to the rows in `tableRows[table]`.
const rpcMock = vi.fn();
const tableRows = {};
const chain = (table) => {
  const q = {};
  for (const m of ['select', 'eq', 'gte', 'lt', 'lte', 'order', 'limit', 'range']) q[m] = () => q;
  q.single = async () => ({ data: { id: 'u1', role: 'admin', branch_id: 'b1', org_id: 'org1' }, error: null });
  q.maybeSingle = q.single;
  q.then = (res, rej) => Promise.resolve({ data: tableRows[table] || [], error: null }).then(res, rej);
  return q;
};
vi.mock('lib/supabase', () => ({
  supabase: {
    auth: {
      getUser: async () => ({ data: { user: { id: 'u1' } } }),
      getSession: async () => ({ data: { session: { user: { id: 'u1' }, access_token: 't1' } } }),
    },
    from: (table) => chain(table),
    rpc: (...args) => rpcMock(...args),
  },
  supabaseCustomer: {},
  supabasePlatform: {},
}));

const { enrollMember, topUpMembership, renewMembership, issuePackage, getWalletProductSalesForDate } = await import('./api');

const lastCall = () => rpcMock.mock.calls.at(-1);
beforeEach(() => { rpcMock.mockReset(); rpcMock.mockResolvedValue({ data: 'id-1', error: null }); for (const k of Object.keys(tableRows)) delete tableRows[k]; });

const split = [{ amount: 5000, paymentMode: 'Cash' }, { amount: 10000, paymentMode: 'Esewa' }];
const one = [{ amount: 15000, paymentMode: 'Esewa' }];

describe('split payment: p_tenders is sent only for 2+ tenders', () => {
  it('enrollMember: 2 tenders send p_tenders AND the first mode as p_payment_mode', async () => {
    await enrollMember({ customerId: 'c', tierId: 't', initialDeposit: 15000, paymentMode: 'Cash', tenders: split });
    const [fn, args] = lastCall();
    expect(fn).toBe('enroll_member');
    expect(args.p_tenders).toEqual([{ amount: 5000, payment_mode: 'Cash' }, { amount: 10000, payment_mode: 'Esewa' }]);
    expect(args.p_payment_mode).toBe('Cash');
  });
  it('enrollMember: one tender sends only the legacy mode (no p_tenders key)', async () => {
    await enrollMember({ customerId: 'c', tierId: 't', initialDeposit: 15000, paymentMode: 'Cash', tenders: one });
    const args = lastCall()[1];
    expect('p_tenders' in args).toBe(false);
    expect(args.p_payment_mode).toBe('Esewa');
  });
  it('enrollMember: no tenders at all behaves exactly as before', async () => {
    await enrollMember({ customerId: 'c', tierId: 't', initialDeposit: 15000, paymentMode: 'Card' });
    const args = lastCall()[1];
    expect('p_tenders' in args).toBe(false);
    expect(args.p_payment_mode).toBe('Card');
  });
  it('topUpMembership: split uses record_membership_transaction; backdated uses the _backdated RPC; both carry p_tenders', async () => {
    await topUpMembership({ membershipId: 'm', amount: 15000, paymentMode: 'Cash', tenders: split });
    expect(lastCall()[0]).toBe('record_membership_transaction');
    expect(lastCall()[1].p_tenders).toHaveLength(2);
    await topUpMembership({ membershipId: 'm', amount: 15000, paymentMode: 'Cash', tenders: split, backdatedAt: '2026-11-01' });
    expect(lastCall()[0]).toBe('record_membership_transaction_backdated');
    expect(lastCall()[1].p_tenders).toHaveLength(2);
  });
  it('topUpMembership: one tender sends legacy params only', async () => {
    await topUpMembership({ membershipId: 'm', amount: 15000, paymentMode: 'Cash', tenders: one });
    expect('p_tenders' in lastCall()[1]).toBe(false);
    expect(lastCall()[1].p_payment_mode).toBe('Esewa');
  });
  it('renewMembership: split sends p_tenders, single does not', async () => {
    await renewMembership({ membershipId: 'm', amount: 15000, paymentMode: 'Cash', tenders: split });
    expect(lastCall()[0]).toBe('renew_membership');
    expect(lastCall()[1].p_tenders).toHaveLength(2);
    await renewMembership({ membershipId: 'm', amount: 15000, paymentMode: 'Cash', tenders: one });
    expect('p_tenders' in lastCall()[1]).toBe(false);
  });
  it('issuePackage: split sends p_tenders + p_payment_method; single/none send p_payment_method only', async () => {
    const base = { orgId: 'o', branchId: 'b', packageTypeId: 'pt', customerId: 'c', paidAmount: 15000 };
    await issuePackage({ ...base, paymentMethod: 'Cash', tenders: split });
    expect(lastCall()[0]).toBe('issue_package');
    expect(lastCall()[1].p_tenders).toHaveLength(2);
    expect(lastCall()[1].p_payment_method).toBe('Cash');
    await issuePackage({ ...base, paymentMethod: 'Cash', tenders: one });
    expect('p_tenders' in lastCall()[1]).toBe(false);
    expect(lastCall()[1].p_payment_method).toBe('Esewa');
    await issuePackage({ ...base, paymentMethod: 'Card' });
    expect('p_tenders' in lastCall()[1]).toBe(false);
    expect(lastCall()[1].p_payment_method).toBe('Card');
  });
  it('a split that does not add up is refused client-side, before any RPC', async () => {
    const res = await enrollMember({ customerId: 'c', tierId: 't', initialDeposit: 15000, paymentMode: 'Cash', tenders: [{ amount: 5000, paymentMode: 'Cash' }, { amount: 9000, paymentMode: 'Esewa' }] });
    expect(res.error).toBeTruthy();
    expect(rpcMock).not.toHaveBeenCalled();
  });
});

describe('getWalletProductSalesForDate: mode breakdown with split package rows', () => {
  it('a split package lands in each of its methods; legacy rows still count once', async () => {
    tableRows.membership_transactions = [{ amount: 1000, payment_mode: 'Cash' }];
    tableRows.package_tenders = [
      { amount: 4000, payment_mode: 'Cash' },    // split package, leg 1
      { amount: 6000, payment_mode: 'Esewa' },   // split package, leg 2
      { amount: 35000, payment_mode: 'Cash' },   // legacy package (view already defaulted a NULL method to Cash)
    ];
    const r = await getWalletProductSalesForDate('b1', '2026-11-29');
    expect(r.packageSoldTotal).toBe(45000);
    expect(r.membershipSoldTotal).toBe(1000);
    expect(r.modeBreakdown.cash).toBe(1000 + 4000 + 35000);
    expect(r.modeBreakdown.cash + r.modeBreakdown.card + r.modeBreakdown.fonepay).toBe(46000);
    expect(r.byMode.Esewa).toBe(6000);
    expect(r.byMode.Cash).toBe(40000);
  });
});
