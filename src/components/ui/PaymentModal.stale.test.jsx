// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, waitFor, act, cleanup } from '@testing-library/react';

// ZNLY-668 follow-up 1: Collect refused because the screen is out of date (a service cancelled, a price changed) asks the host to re-read
// (onStale), and the words say what really happens next: "up to date" only when a host re-reads, else "close checkout and open it again".
vi.mock('../../lib/supabase', () => ({ supabase: { from: () => ({ select: () => ({ eq: () => ({ then: (f) => f({ data: [] }) }) }) }), rpc: async () => ({ data: null }), auth: {} } }));
vi.mock('../../services/api', async (orig) => {
  const real = await orig();
  const quiet = Object.fromEntries(Object.keys(real).filter((k) => /^(fetch|get|search|resolve|apply)/.test(k)).map((k) => [k, vi.fn(async () => ({ data: null, error: null }))]));
  return { ...real, ...quiet };
});
vi.mock('../../lib/featureFlags', async (orig) => ({ ...(await orig()), MEMBERSHIP_ENABLED: true }));
vi.mock('../../contexts/OrgContext', () => ({ useOrg: () => ({ paymentMethods: ['Cash'], orgName: 'T', multiServiceBookings: false }) }));
vi.mock('../../contexts/BranchContext', () => ({ useBranch: () => ({ branchName: 'B' }) }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { role: 'manager' } }), useViewOnly: () => false }));
vi.mock('../../hooks/useIndustry', () => ({ useIndustry: () => ({ treatmentWord: 'Treatment', treatmentWordLower: 'treatment' }) }));

import PaymentModal from './PaymentModal';
import { plainError } from '../../services/api';
import { UPDATED_NOTE, REOPEN_NOTE, ALREADY_PAID_MESSAGE } from '../../services/checkoutAllocation';

// BoardUI checkout asks "Collect NPR x by Cash?" first: pressing Collect opens it, "Yes, collect" submits.
const yesBtn = () => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Yes, collect');
const yes = async () => { await waitFor(() => expect(yesBtn()).toBeTruthy()); await act(async () => { fireEvent.click(yesBtn()); }); };
const uuid = '3f2b8c1e-9a4d-4e7b-8c5a-1d2e3f4a5b6c';
const row = (bookingId, number, service, price) => ({ id: number, bookingId, bookingNumber: number, booking_number: number, service, base_amount: price, discount_amount: 0, final_amount: price, amountPaid: 0, status: 'Confirmed', paymentStatus: 'unpaid' });
const lip = row('lip', 'BK-20261211-0020', 'Upper Lip', 99);
const brows = row('brows', 'BK-20261211-0019', 'Brows Shaping', 349);

const collectWith = async (serverMessage, onStale) => {
  const onConfirm = vi.fn(async () => ({ error: plainError({ code: 'P0001', message: serverMessage }) })); // the real wrapped shape
  render(React.createElement(PaymentModal, { booking: lip, addOnCandidates: [brows], additionalBookings: [brows], onConfirm, onClose: () => {}, onStale }));
  const collect = () => [...document.querySelectorAll('button')].find((b) => /^Collect/.test(b.textContent.trim()));
  await waitFor(() => expect(collect().disabled).toBe(false));
  await act(async () => { fireEvent.click(collect()); }); await yes();
  await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
  return onConfirm;
};

describe('Checkout refused for out-of-date data (ZNLY-668 follow-up 1)', () => {
  afterEach(cleanup);
  it('a cancelled service: the host re-reads and the words say the list is updated', async () => {
    const onStale = vi.fn();
    await collectWith(`record_group_payment: booking ${uuid} is not in a payable state (Cancelled)`, onStale);
    await waitFor(() => expect(onStale).toHaveBeenCalledTimes(1));
    expect(document.body.textContent).toContain(UPDATED_NOTE);
    expect(document.body.textContent).not.toContain(REOPEN_NOTE);
  });
  it('a price changed on another device: re-read, updated words', async () => {
    const onStale = vi.fn();
    await collectWith('OVERPAYMENT_PRICE_CHANGED: amount exceeds remaining balance', onStale);
    await waitFor(() => expect(onStale).toHaveBeenCalledTimes(1));
    expect(document.body.textContent).toContain(UPDATED_NOTE);
  });
  it('ZNLY-691: Collect names the price each booking showed; the server\'s PRICE_CHANGED re-reads and says so in plain words', async () => {
    const onStale = vi.fn();
    const onConfirm = await collectWith('PRICE_CHANGED: The price changed while you were paying. Check the new total and pay again.', onStale);
    expect(onConfirm.mock.calls[0][0].expectedFinals).toEqual({ lip: 99, brows: 349 });
    await waitFor(() => expect(onStale).toHaveBeenCalledTimes(1));
    expect(document.body.textContent).toContain('The price changed while you were paying. Check the new total and pay again.');
    expect(document.body.textContent).not.toMatch(/PRICE_CHANGED/);
  });
  it('paid in another tab: the already-paid words, Close instead of Collect, and a re-read', async () => {
    const onStale = vi.fn();
    await collectWith(`record_group_payment: booking ${uuid} has already been paid`, onStale);
    await waitFor(() => expect(document.body.textContent).toContain(ALREADY_PAID_MESSAGE));
    expect(onStale).toHaveBeenCalledTimes(1);
    expect([...document.querySelectorAll('button')].some((b) => /^Collect/.test(b.textContent.trim()))).toBe(false);
  });
  it('paid in another tab, after the re-read (nothing left to pay): Close, and no "Enter an amount" under it', async () => {
    const onConfirm = vi.fn(async () => ({ error: plainError({ code: 'P0001', message: `record_group_payment: booking ${uuid} has already been paid` }) }));
    const props = (b) => ({ booking: b, addOnCandidates: [], additionalBookings: [], onConfirm, onClose: () => {}, onStale: vi.fn() });
    const { rerender } = render(React.createElement(PaymentModal, props(lip)));
    const collect = () => [...document.querySelectorAll('button')].find((b) => /^Collect/.test(b.textContent.trim()));
    await waitFor(() => expect(collect().disabled).toBe(false));
    await act(async () => { fireEvent.click(collect()); }); await yes();
    await waitFor(() => expect(document.body.textContent).toContain(ALREADY_PAID_MESSAGE));
    rerender(React.createElement(PaymentModal, props({ ...lip, amountPaid: 99, paymentStatus: 'paid' }))); // what the host's re-read hands over
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect([...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Close')).toBe(true);
    expect(document.querySelector('[data-testid="checkout-reason"]')).toBeNull();
  });
  it('a host that does not re-read: the words still say to reopen', async () => {
    await collectWith(`record_group_payment: booking ${uuid} is not in a payable state (Cancelled)`, undefined);
    await waitFor(() => expect(document.body.textContent).toContain(REOPEN_NOTE));
    expect(document.body.textContent).not.toContain(UPDATED_NOTE);
  });
});

describe('Collect stays off while the host re-read has failed (ZNLY-668 part 3)', () => {
  afterEach(cleanup);
  it('readFailed: Collect disabled, the alert shows, Retry calls the host', async () => {
    const onRetryRead = vi.fn();
    render(React.createElement(PaymentModal, { booking: lip, addOnCandidates: [], additionalBookings: [], onConfirm: vi.fn(), onClose: () => {}, readFailed: true, onRetryRead }));
    const collect = () => [...document.querySelectorAll('button')].find((b) => /^Collect|^Leave/.test(b.textContent.trim()));
    await waitFor(() => expect(document.querySelector('[data-testid="read-failed"]')).toBeTruthy());
    expect(collect().disabled).toBe(true);
    fireEvent.click([...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Retry'));
    expect(onRetryRead).toHaveBeenCalled();
  });
});

describe('Member discount mismatch refreshes the member context too (ZNLY-668 part 3)', () => {
  afterEach(cleanup);
  it('after the stale refusal the next Collect charges the live due (160), not the old one (150)', async () => {
    const api = await import('../../services/api');
    const ctx = (base, disc, memberDiscount) => ({ bk1: { booking: { id: 'bk1', status: 'Confirmed', isLocked: false, paymentStatus: 'partial', baseAmount: base, discountAmount: disc, memberDiscount, amountPaid: 20, finalAmount: base - disc, serviceCategory: 'spa' }, membership: { balance: 5000, activationDate: '2026-01-01', expiryDate: '2099-01-01', tierName: 'Gold', tierDiscountRules: { spa: 10 } } } });
    let phase = 0; // 0 = what checkout opened with (10% = 10 off base 100); 1 = after the member save: base raised to 200 elsewhere, server due is 160
    api.fetchMemberDiscountContext.mockImplementation(async () => ({ data: phase ? ctx(200, 20, 'applied') : ctx(100, 0, null) }));
    api.applyMemberDiscount.mockImplementation(async () => { phase = 1; return { data: {}, error: null }; });
    const mk = (final) => ({ bookingId: 'bk1', id: 'BK-1', service: { name: 'Facial' }, base_amount: final, final_amount: final, discount_amount: 0, amountPaid: 20, amountDue: undefined, paymentStatus: 'partial', status: 'Confirmed' });
    const onConfirm = vi.fn(async () => ({ data: {}, error: null }));
    const onStale = vi.fn();
    const props = (b) => ({ booking: b, addOnCandidates: [], additionalBookings: [], onConfirm, onClose: () => {}, onStale });
    const { rerender } = render(React.createElement(PaymentModal, props(mk(100))));
    const collect = () => [...document.querySelectorAll('button')].find((b) => /^Collect/.test(b.textContent.trim()));
    await waitFor(() => expect(document.body.textContent).toMatch(/Member saves NPR 10/));
    await waitFor(() => expect(collect().disabled).toBe(false));
    await act(async () => { fireEvent.click(collect()); }); await yes();
    await waitFor(() => expect(onStale).toHaveBeenCalledTimes(1));
    expect(onConfirm).not.toHaveBeenCalled();
    rerender(React.createElement(PaymentModal, props({ ...mk(180), base_amount: 200, discount_amount: 20 }))); // what the host's re-read hands over
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    await waitFor(() => expect(collect().disabled).toBe(false));
    expect(document.body.textContent).toMatch(/160/);
    expect(document.body.textContent).not.toMatch(/150/);
  });
});

describe('One stale-refusal path (ZNLY-668 part 4)', () => {
  afterEach(cleanup);
  it('payment refused after the member change was saved and verified: next Collect offers 60 (80 - 20), not 50', async () => {
    const api = await import('../../services/api');
    const ctx = (base, disc, memberDiscount) => ({ bk1: { booking: { id: 'bk1', status: 'Confirmed', isLocked: false, paymentStatus: 'partial', baseAmount: base, discountAmount: disc, memberDiscount, amountPaid: 20, finalAmount: base - disc, serviceCategory: 'spa' }, membership: { balance: 5000, activationDate: '2026-01-01', expiryDate: '2099-01-01', tierName: 'Gold', tierDiscountRules: { spa: 10 } } } });
    api.fetchMemberDiscountContext.mockReset();
    api.applyMemberDiscount.mockReset();
    let phase = 0; // 0 opened, 1 after the member save (verify), 2 after the refusal
    api.fetchMemberDiscountContext.mockImplementation(async () => ({ data: [ctx(100, 0, null), ctx(100, 10, 'applied'), ctx(100, 20, 'applied')][phase] }));
    const mk = (final) => ({ bookingId: 'bk1', id: 'BK-1', service: { name: 'Facial' }, base_amount: 100, final_amount: final, discount_amount: 100 - final, amountPaid: 20, amountDue: undefined, paymentStatus: 'partial', status: 'Confirmed' });
    api.applyMemberDiscount.mockImplementation(async () => { phase = 1; return { data: {}, error: null }; }); // the verify read then shows final 90, due 70 = the screen
    const onConfirm = vi.fn(async () => { phase = 2; return { error: plainError({ code: 'P0001', message: 'OVERPAYMENT_PRICE_CHANGED: amount exceeds remaining balance' }) }; }); // another session set the final to 80
    const onStale = vi.fn();
    const props = (b) => ({ booking: b, addOnCandidates: [], additionalBookings: [], onConfirm, onClose: () => {}, onStale });
    const { rerender } = render(React.createElement(PaymentModal, props(mk(100))));
    const collect = () => [...document.querySelectorAll('button')].find((b) => /^Collect/.test(b.textContent.trim()));
    await waitFor(() => expect(document.body.textContent).toMatch(/Member saves NPR 10/));
    await waitFor(() => expect(collect().disabled).toBe(false));
    await act(async () => { fireEvent.click(collect()); }); await yes();
    await waitFor(() => expect(onStale).toHaveBeenCalledTimes(1)); // the RPC refused
    rerender(React.createElement(PaymentModal, props(mk(80)))); // what the host's re-read hands over
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    await waitFor(() => expect(collect().disabled).toBe(false));
    expect(document.body.textContent).toMatch(/60/);
    expect(document.body.textContent).not.toMatch(/\b50\b/);
  });
  it('ZNLY-691: a member discount saved at Collect: the price sent is the server\'s answer after the save (90), not the screen\'s old 100', async () => {
    const api = await import('../../services/api');
    const ctx = (base, disc, memberDiscount) => ({ bk1: { booking: { id: 'bk1', status: 'Confirmed', isLocked: false, paymentStatus: 'partial', baseAmount: base, discountAmount: disc, memberDiscount, amountPaid: 20, finalAmount: base - disc, serviceCategory: 'spa' }, membership: { balance: 5000, activationDate: '2026-01-01', expiryDate: '2099-01-01', tierName: 'Gold', tierDiscountRules: { spa: 10 } } } });
    api.fetchMemberDiscountContext.mockReset();
    api.applyMemberDiscount.mockReset();
    let phase = 0;
    api.fetchMemberDiscountContext.mockImplementation(async () => ({ data: [ctx(100, 0, null), ctx(100, 10, 'applied')][phase] }));
    api.applyMemberDiscount.mockImplementation(async () => { phase = 1; return { data: {}, error: null }; });
    const onConfirm = vi.fn(async () => ({ data: {}, error: null }));
    const b = { bookingId: 'bk1', id: 'BK-1', service: { name: 'Facial' }, base_amount: 100, final_amount: 100, discount_amount: 0, amountPaid: 20, paymentStatus: 'partial', status: 'Confirmed' };
    render(React.createElement(PaymentModal, { booking: b, addOnCandidates: [], additionalBookings: [], onConfirm, onClose: () => {}, onStale: vi.fn() }));
    const collect = () => [...document.querySelectorAll('button')].find((x) => /^Collect/.test(x.textContent.trim()));
    await waitFor(() => expect(document.body.textContent).toMatch(/Member saves NPR 10/));
    await waitFor(() => expect(collect().disabled).toBe(false));
    await act(async () => { fireEvent.click(collect()); }); await yes();
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(onConfirm.mock.calls[0][0].expectedFinals).toEqual({ bk1: 90 });
  });
  it('a booking with no member: after a refusal Collect is off until the host has re-read, then on again', async () => {
    const api = await import('../../services/api');
    api.fetchMemberDiscountContext.mockReset();
    api.fetchMemberDiscountContext.mockResolvedValue({ data: {} });
    const onConfirm = vi.fn(async () => ({ error: plainError({ code: 'P0001', message: 'OVERPAYMENT_PRICE_CHANGED: amount exceeds remaining balance' }) }));
    const props = (seq) => ({ booking: lip, addOnCandidates: [], additionalBookings: [], onConfirm, onClose: () => {}, onStale: vi.fn(), hostReadSeq: seq });
    const { rerender } = render(React.createElement(PaymentModal, props(0)));
    const collect = () => [...document.querySelectorAll('button')].find((b) => /^Collect/.test(b.textContent.trim()));
    await waitFor(() => expect(collect().disabled).toBe(false));
    await act(async () => { fireEvent.click(collect()); }); await yes();
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(collect().disabled).toBe(true); // the host has not re-read yet
    rerender(React.createElement(PaymentModal, props(1)));
    await waitFor(() => expect(collect().disabled).toBe(false));
  });
  it('ZNLY-691: after PRICE_CHANGED the next Collect uses a NEW idempotency key (an old key would replay an old price)', async () => {
    const api = await import('../../services/api');
    api.fetchMemberDiscountContext.mockReset();
    api.fetchMemberDiscountContext.mockResolvedValue({ data: {} });
    const onConfirm = vi.fn(async () => ({ error: plainError({ code: 'P0001', message: 'PRICE_CHANGED: The price changed while you were paying. Check the new total and pay again.' }) }));
    const props = (seq) => ({ booking: lip, addOnCandidates: [], additionalBookings: [], onConfirm, onClose: () => {}, onStale: vi.fn(), hostReadSeq: seq });
    const { rerender } = render(React.createElement(PaymentModal, props(0)));
    const collect = () => [...document.querySelectorAll('button')].find((b) => /^Collect/.test(b.textContent.trim()));
    await waitFor(() => expect(collect().disabled).toBe(false));
    await act(async () => { fireEvent.click(collect()); }); await yes();
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    rerender(React.createElement(PaymentModal, props(1)));
    await waitFor(() => expect(collect().disabled).toBe(false));
    await act(async () => { fireEvent.click(collect()); }); await yes();
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(2));
    expect(onConfirm.mock.calls[1][0].idempotencyKey).not.toBe(onConfirm.mock.calls[0][0].idempotencyKey);
  });
  it('price RAISED elsewhere, member context lands first: Collect stays off until the host lands, then shows the higher due (115)', async () => {
    const api = await import('../../services/api');
    const ctx = (base, disc, memberDiscount) => ({ bk1: { booking: { id: 'bk1', status: 'Confirmed', isLocked: false, paymentStatus: 'partial', baseAmount: base, discountAmount: disc, memberDiscount, amountPaid: 20, finalAmount: base - disc, serviceCategory: 'spa' }, membership: { balance: 5000, activationDate: '2026-01-01', expiryDate: '2099-01-01', tierName: 'Gold', tierDiscountRules: { spa: 10 } } } });
    api.fetchMemberDiscountContext.mockReset();
    api.applyMemberDiscount.mockReset();
    api.applyMemberDiscount.mockResolvedValue({ data: {}, error: null });
    let phase = 0;
    api.fetchMemberDiscountContext.mockImplementation(async () => ({ data: [ctx(100, 0, null), ctx(100, 10, 'applied'), ctx(150, 15, 'applied')][phase] })); // raised to 150: final 135, due 115
    api.applyMemberDiscount.mockImplementation(async () => { phase = 1; return { data: {}, error: null }; });
    const mk = (base, disc) => ({ bookingId: 'bk1', id: 'BK-1', service: { name: 'Facial' }, base_amount: base, final_amount: base - disc, discount_amount: disc, amountPaid: 20, paymentStatus: 'partial', status: 'Confirmed' });
    const onConfirm = vi.fn(async () => { phase = 2; return { error: plainError({ code: 'P0001', message: 'OVERPAYMENT_PRICE_CHANGED: amount exceeds remaining balance' }) }; });
    const props = (b, seq) => ({ booking: b, addOnCandidates: [], additionalBookings: [], onConfirm, onClose: () => {}, onStale: vi.fn(), hostReadSeq: seq });
    const { rerender } = render(React.createElement(PaymentModal, props(mk(100, 0), 0)));
    const collect = () => [...document.querySelectorAll('button')].find((b) => /^Collect/.test(b.textContent.trim()));
    await waitFor(() => expect(document.body.textContent).toMatch(/Member saves NPR 10/));
    await waitFor(() => expect(collect().disabled).toBe(false));
    await act(async () => { fireEvent.click(collect()); }); await yes();
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); }); // the member context has landed, the host has not
    expect(collect().disabled).toBe(true);
    rerender(React.createElement(PaymentModal, props(mk(150, 15), 1)));
    await waitFor(() => expect(collect().disabled).toBe(false));
    expect(document.body.textContent).toMatch(/115/);
  });
  it('a read finished while the submit ran: the refusal still waits for the NEXT read (ZNLY-668 part 6)', async () => {
    const api = await import('../../services/api');
    api.fetchMemberDiscountContext.mockReset();
    api.fetchMemberDiscountContext.mockResolvedValue({ data: {} });
    let rerenderFn;
    const onConfirm = vi.fn(async () => { rerenderFn(2); await new Promise((r) => setTimeout(r, 20)); return { error: plainError({ code: 'P0001', message: 'OVERPAYMENT_PRICE_CHANGED: amount exceeds remaining balance' }) }; }); // a read lands (seq 2) before the refusal is handled
    const props = (seq) => ({ booking: lip, addOnCandidates: [], additionalBookings: [], onConfirm, onClose: () => {}, onStale: vi.fn(), hostReadSeq: seq });
    const { rerender } = render(React.createElement(PaymentModal, props(1)));
    rerenderFn = (seq) => rerender(React.createElement(PaymentModal, props(seq)));
    const collect = () => [...document.querySelectorAll('button')].find((b) => /^Collect/.test(b.textContent.trim()));
    await waitFor(() => expect(collect().disabled).toBe(false));
    await act(async () => { fireEvent.click(collect()); }); await yes();
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(collect().disabled).toBe(true); // seq is still 2: the read the refusal asked for has not finished
    rerender(React.createElement(PaymentModal, props(3)));
    await waitFor(() => expect(collect().disabled).toBe(false));
  });
});
