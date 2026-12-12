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
vi.mock('../../contexts/OrgContext', () => ({ useOrg: () => ({ paymentMethods: ['Cash'], orgName: 'T', multiServiceBookings: false }) }));
vi.mock('../../contexts/BranchContext', () => ({ useBranch: () => ({ branchName: 'B' }) }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { role: 'manager' } }) }));
vi.mock('../../hooks/useIndustry', () => ({ useIndustry: () => ({ treatmentWord: 'Treatment', treatmentWordLower: 'treatment' }) }));

import PaymentModal from './PaymentModal';
import { plainError } from '../../services/api';
import { UPDATED_NOTE, REOPEN_NOTE, ALREADY_PAID_MESSAGE } from '../../services/checkoutAllocation';

const uuid = '3f2b8c1e-9a4d-4e7b-8c5a-1d2e3f4a5b6c';
const row = (bookingId, number, service, price) => ({ id: number, bookingId, bookingNumber: number, booking_number: number, service, base_amount: price, discount_amount: 0, final_amount: price, amountPaid: 0, status: 'Confirmed', paymentStatus: 'unpaid' });
const lip = row('lip', 'BK-20261211-0020', 'Upper Lip', 99);
const brows = row('brows', 'BK-20261211-0019', 'Brows Shaping', 349);

const collectWith = async (serverMessage, onStale) => {
  const onConfirm = vi.fn(async () => ({ error: plainError({ code: 'P0001', message: serverMessage }) })); // the real wrapped shape
  render(React.createElement(PaymentModal, { booking: lip, addOnCandidates: [brows], additionalBookings: [brows], onConfirm, onClose: () => {}, onStale }));
  const collect = () => [...document.querySelectorAll('button')].find((b) => /^Collect/.test(b.textContent.trim()));
  await waitFor(() => expect(collect().disabled).toBe(false));
  await act(async () => { fireEvent.click(collect()); });
  await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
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
    await act(async () => { fireEvent.click(collect()); });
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
