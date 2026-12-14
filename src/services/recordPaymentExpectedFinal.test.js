import { describe, it, expect, vi, beforeEach } from 'vitest';

// ZNLY-691 slice 2: recordPayment sends the price its screen showed, and refuses (nothing written) when the booking's price is different.
const rpcMock = vi.fn();
let booking;
let paymentRows = []; // the payments table's rows (a real prior payment)
let listError = null; // makes the bulk read of bookings (the .in() list) fail
const chain = (table) => {
  const q = {};
  for (const m of ['select', 'eq', 'in', 'gte', 'lt', 'lte', 'order', 'limit', 'range']) q[m] = () => q;
  q.single = async () => (table === 'bookings' ? { data: booking, error: null } : { data: { id: 'u1', role: 'admin', branch_id: 'b1', org_id: 'org1' }, error: null });
  q.maybeSingle = q.single;
  q.then = (res, rej) => Promise.resolve(table === 'bookings' ? (listError ? { data: null, error: listError } : { data: [booking], error: null }) : { data: table === 'payments' ? paymentRows : [], error: null }).then(res, rej);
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
  paymentRows = []; listError = null;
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
    paymentRows = [{ amount: 600 }]; // a real prior payment: the balance is 400, the price still 1000 (a balance-based comparison would refuse)
    booking.payments = [{ amount: 600 }];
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
  it('assertPricesCurrent never fails open: a failed read refuses, nothing written', async () => {
    listError = { message: 'network' };
    const r = await assertPricesCurrent({ bk1: 1000 });
    expect(r.error.code).toBe('PRICE_CHECK_FAILED');
    expect(r.error.message).toMatch(/could not check/i);
    expect(paymentCalls()).toHaveLength(0);
  });
  it('assertPricesCurrent: a booking missing from the read refuses too', async () => {
    const r = await assertPricesCurrent({ bk1: 1000, gone: 500 });
    expect(r.error.code).toBe('PRICE_CHECK_FAILED');
  });
  it('fetchPayMoney keeps returning {} on a failed read for its other callers', async () => {
    listError = { message: 'network' };
    expect(await fetchPayMoney(['bk1'])).toEqual({});
    await expect(fetchPayMoney(['bk1'], { strict: true })).rejects.toBeTruthy();
  });
  it('wallet tender: p_expected_final goes to record_membership_payment; the server refusal keeps its PRICE_CHANGED code', async () => {
    const mt = [{ amount: 1000, paymentMode: 'Membership' }];
    await recordPayment({ bookingId: 'bk1', tenders: mt, expectedFinal: 1000 });
    const call = rpcMock.mock.calls.find(([fn]) => fn === 'record_membership_payment');
    expect(call[1].p_expected_final).toBe(1000);
    rpcMock.mockImplementation(async (fn) => (fn === 'record_membership_payment' ? { data: null, error: { message: 'PRICE_CHANGED: The price changed while you were paying.' } } : { data: { payment_ids: [] }, error: null }));
    const r = await recordPayment({ bookingId: 'bk1', tenders: mt, expectedFinal: 1000 });
    expect(r.error.code).toBe('PRICE_CHANGED');
  });
  it('package session: p_expected_final goes to redeem_package_session, and a refusal writes no payment', async () => {
    const pt = [{ amount: 1000, paymentMode: 'SessionPackage', packageId: 'pk1' }];
    rpcMock.mockImplementation(async (fn) => (fn === 'redeem_package_session' ? { data: null, error: { message: 'PRICE_CHANGED: The price changed while you were paying.' } } : { data: { payment_ids: ['p1'] }, error: null }));
    const r = await recordPayment({ bookingId: 'bk1', tenders: pt, expectedFinal: 1000 });
    expect(rpcMock.mock.calls.find(([fn]) => fn === 'redeem_package_session')[1].p_expected_final).toBe(1000);
    expect(r.error.code).toBe('PRICE_CHANGED');
    expect(paymentCalls()).toHaveLength(0);
  });
  it('a refusal after some tenders were recorded carries `saved` on the error (every host hands the error on)', async () => {
    booking.final_amount = 100;
    rpcMock.mockImplementation(async (fn) => (fn === 'record_membership_payment' ? { data: null, error: { message: 'PRICE_CHANGED: The price changed while you were paying.' } } : { data: { payment_ids: ['p1'] }, error: null }));
    const r = await recordPayment({ bookingId: 'bk1', tenders: [{ amount: 50, paymentMode: 'Cash' }, { amount: 50, paymentMode: 'Membership' }], expectedFinal: 100 });
    expect(r.error.code).toBe('PRICE_CHANGED');
    expect(r.error.saved).toBe(50);
    const none = await recordPayment({ bookingId: 'bk1', tenders: [{ amount: 100, paymentMode: 'Membership' }], expectedFinal: 100 });
    expect(none.error.saved).toBeUndefined();
  });
  it('ZNLY-691: a membership call lost in transport is UNCONFIRMED (not "not recorded"); a database refusal stays a refusal', async () => {
    booking.final_amount = 100;
    const lost = (error) => rpcMock.mockImplementation(async (fn) => (fn === 'record_membership_payment' ? { data: null, error } : { data: { payment_ids: ['p1'] }, error: null }));
    const tenders = [{ amount: 50, paymentMode: 'Cash' }, { amount: 50, paymentMode: 'Membership' }];
    for (const e of [{ message: 'TypeError: Failed to fetch' }, { code: '', message: 'timeout' }, { code: '57014', message: 'canceling statement' }, { code: 'PGRST301', message: 'JWT expired' }]) {
      lost(e);
      const r = await recordPayment({ bookingId: 'bk1', tenders, expectedFinal: 100 });
      expect(r.error.saved).toBe(50);
      expect(r.error.unconfirmed).toBe(50);
    }
    lost({ code: 'P0001', message: 'insufficient wallet balance' });
    const refused = await recordPayment({ bookingId: 'bk1', tenders, expectedFinal: 100 });
    expect(refused.error.unconfirmed).toBeUndefined();
    const f = await (async () => { lost({ message: 'Failed to fetch' }); return recordBundledAllocationsDetailed({ allocations: [{ bookingId: 'bk1', tenders }], bookings: [{ bookingId: 'bk1', bookingNumber: 'BK-9' }], expectedFinals: { bk1: 100 } }); })();
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ unconfirmed: true, amount: 50 });
    expect(f[0].text).toContain("We couldn't confirm the membership payment");
  });
  it('a package tender with nothing left to settle redeems no session', async () => {
    booking.final_amount = 100;
    await recordPayment({ bookingId: 'bk1', tenders: [{ amount: 100, paymentMode: 'Cash' }, { amount: 1, paymentMode: 'SessionPackage', packageId: 'pk1' }], expectedFinal: 100 });
    expect(rpcMock.mock.calls.filter(([fn]) => fn === 'redeem_package_session')).toHaveLength(0);
  });
  it('a bundled booking that failed part-way reports only the UNSAVED amount (Cash 50 saved, wallet 50 refused)', async () => {
    booking.final_amount = 100;
    rpcMock.mockImplementation(async (fn) => (fn === 'record_membership_payment' ? { data: null, error: { code: 'P0001', message: 'insufficient wallet balance' } } : { data: { payment_ids: ['p1'] }, error: null }));
    const f = await recordBundledAllocationsDetailed({ allocations: [{ bookingId: 'bk1', tenders: [{ amount: 50, paymentMode: 'Cash' }, { amount: 50, paymentMode: 'Membership' }] }], bookings: [{ bookingId: 'bk1', bookingNumber: 'BK-9' }], expectedFinals: { bk1: 100 } });
    expect(f).toHaveLength(1);
    expect(f[0].amount).toBe(50);
  });
  it('package session: ONE call redeems AND records the payment (no separate payment write), with the key and amount', async () => {
    const pt = [{ amount: 1000, paymentMode: 'SessionPackage', packageId: 'pk1' }];
    const r = await recordPayment({ bookingId: 'bk1', tenders: pt, expectedFinal: 1000, idempotencyKey: '11111111-1111-4111-8111-111111111111' });
    expect(r.error).toBeNull();
    const call = rpcMock.mock.calls.find(([fn]) => fn === 'redeem_package_session')[1];
    expect(call).toMatchObject({ p_package_id: 'pk1', p_payment_amount: 1000, p_expected_final: 1000 });
    expect(call.p_idempotency_key).toBeTruthy();
    expect(paymentCalls()).toHaveLength(0);
    expect(r.data.paymentIds).toEqual(['p1']); // the payment the redemption recorded comes back
  });
  it('package session: a same-key retry with another amount arrives as REPLAY_AMOUNT_MISMATCH, not as success', async () => {
    rpcMock.mockImplementation(async (fn) => (fn === 'redeem_package_session' ? { data: null, error: { message: 'REPLAY_AMOUNT_MISMATCH: This payment was already recorded with a different amount. Reopen checkout to see the current balance.' } } : { data: { payment_ids: [] }, error: null }));
    const r = await recordPayment({ bookingId: 'bk1', tenders: [{ amount: 1000, paymentMode: 'SessionPackage', packageId: 'pk1' }], expectedFinal: 1000 });
    expect(r.error.code).toBe('REPLAY_AMOUNT_MISMATCH');
    expect(r.error.message).toMatch(/different amount/);
  });
  it('fetchPayMoney strict throws when a requested booking is missing from the read', async () => {
    const { fetchPayMoney } = await import('./api');
    await expect(fetchPayMoney(['bk1', 'ghost'], { strict: true })).rejects.toThrow();
  });
  it.each([
    ['ReferralWallet', {}, 'record_referral_wallet_payment'],
    ['ReferralVoucher', { referralId: 'rf1' }, 'redeem_referral_voucher'],
    ['VoucherWallet', { voucherId: 'v1' }, 'record_voucher_wallet_payment'],
    ['VoucherWallet', {}, 'record_voucher_wallet_payment_pooled'],
  ])('%s tender: p_expected_final goes to %s%s and its refusal keeps the PRICE_CHANGED code', async (mode, extra, fn) => {
    const tt = [{ amount: 1000, paymentMode: mode, ...extra }];
    await recordPayment({ bookingId: 'bk1', tenders: tt, expectedFinal: 1000 });
    expect(rpcMock.mock.calls.find(([name]) => name === fn)[1].p_expected_final).toBe(1000);
    rpcMock.mockImplementation(async (name) => (name === fn ? { data: null, error: { message: 'PRICE_CHANGED: The price changed while you were paying.' } } : { data: { payment_ids: [] }, error: null }));
    const r = await recordPayment({ bookingId: 'bk1', tenders: tt, expectedFinal: 1000 });
    expect(r.error.code).toBe('PRICE_CHANGED');
  });
});
