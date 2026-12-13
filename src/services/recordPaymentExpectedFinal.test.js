import { describe, it, expect, vi, beforeEach } from 'vitest';

// ZNLY-691 slice 2: recordPayment sends the price its screen showed, and refuses (nothing written) when the booking's price is different.
const rpcMock = vi.fn();
let booking;
const chain = (table) => {
  const q = {};
  for (const m of ['select', 'eq', 'in', 'gte', 'lt', 'lte', 'order', 'limit', 'range']) q[m] = () => q;
  q.single = async () => (table === 'bookings' ? { data: booking, error: null } : { data: { id: 'u1', role: 'admin', branch_id: 'b1', org_id: 'org1' }, error: null });
  q.maybeSingle = q.single;
  q.then = (res, rej) => Promise.resolve({ data: table === 'bookings' ? [booking] : [], error: null }).then(res, rej);
  return q;
};
vi.mock('lib/supabase', () => ({
  supabase: {
    auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }), getSession: async () => ({ data: { session: { user: { id: 'u1' }, access_token: 't1' } } }) },
    from: (table) => chain(table),
    rpc: (...args) => rpcMock(...args),
  },
  supabaseCustomer: {},
  supabasePlatform: {},
}));

const { recordPayment, recordBundledAllocations, recordBundledAllocationsDetailed, assertPricesCurrent, fetchPayMoney } = await import('./api');
const tenders = [{ amount: 1000, paymentMode: 'Cash' }];
beforeEach(() => {
  rpcMock.mockReset(); rpcMock.mockResolvedValue({ data: { payment_ids: ['p1'] }, error: null });
  booking = { id: 'bk1', branch_id: 'b1', status: 'Completed', payment_status: 'unpaid', final_amount: 1000, is_locked: false, is_walk_in: false, customer_id: 'c1', date: '2026-12-01', payments: [], payment_refunds: [] };
});
const paymentCalls = () => rpcMock.mock.calls.filter(([fn]) => fn === 'record_booking_payment');

describe('recordPayment expectedFinal', () => {
  it('panel host: sends p_expected_final to the server', async () => {
    const r = await recordPayment({ bookingId: 'bk1', tenders, expectedFinal: 1000 });
    expect(r.error).toBeNull();
    expect(paymentCalls()[0][1].p_expected_final).toBe(1000);
  });
  it('a caller with no price sends no p_expected_final (server skips the check)', async () => {
    await recordPayment({ bookingId: 'bk1', tenders });
    expect('p_expected_final' in paymentCalls()[0][1]).toBe(false);
  });
  it('a different price is refused in plain words and nothing is written', async () => {
    const r = await recordPayment({ bookingId: 'bk1', tenders, expectedFinal: 900 });
    expect(r.error.code).toBe('PRICE_CHANGED');
    expect(r.error.message).toMatch(/price changed/i);
    expect(paymentCalls()).toHaveLength(0);
  });
  it('report-row host: a part payment elsewhere is not a price change (final_amount is compared, not the balance)', async () => {
    booking.payment_status = 'partial';
    const r = await recordPayment({ bookingId: 'bk1', tenders: [{ amount: 400, paymentMode: 'Cash' }], dueHolderName: 'Sam', expectedFinal: 1000 });
    expect(r.error?.code).not.toBe('PRICE_CHANGED'); // the later due-holder write is not mocked; what matters is the payment was sent
    expect(paymentCalls()).toHaveLength(1);
  });
  it('allocation host: each booking carries its own expected price', async () => {
    const failures = await recordBundledAllocations({ allocations: [{ bookingId: 'bk1', tenders }], expectedFinals: { bk1: 900 } });
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatch(/price changed/i);
    const ok = await recordBundledAllocations({ allocations: [{ bookingId: 'bk1', tenders }], expectedFinals: { bk1: 1000 } });
    expect(ok).toHaveLength(0);
    expect(paymentCalls()[0][1].p_expected_final).toBe(1000);
  });
  it('fetchPayMoney: one read returns the current price, paid and due per booking', async () => {
    booking.payments = [{ amount: 300 }];
    expect(await fetchPayMoney(['bk1'])).toEqual({ bk1: { finalAmount: 1000, amountPaid: 300, amountDue: 700 } });
  });
  it('assertPricesCurrent: one stale price refuses the whole payment, before any write', async () => {
    expect(await assertPricesCurrent({ bk1: 1000 })).toBeNull();
    const r = await assertPricesCurrent({ bk1: 900 });
    expect(r.error.code).toBe('PRICE_CHANGED');
    expect(r.error.message).toMatch(/price changed/i);
    expect(paymentCalls()).toHaveLength(0);
  });
  it('a failed bundled booking is reported with its number, amount and reason', async () => {
    const f = await recordBundledAllocationsDetailed({ allocations: [{ bookingId: 'bk1', tenders: [{ amount: 400, paymentMode: 'Cash' }, { amount: 600, paymentMode: 'Card' }] }], bookings: [{ bookingId: 'bk1', bookingNumber: 'BK-9' }], expectedFinals: { bk1: 900 } });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ bookingNumber: 'BK-9', amount: 1000 });
    expect(f[0].reason).toMatch(/price changed/i);
  });
});
