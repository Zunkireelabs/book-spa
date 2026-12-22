// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, waitFor, act, cleanup } from '@testing-library/react';

// ZNLY-691: money that no booking can take is never collected. 2 bookings x 100, entered 150 with "Leave as due": the extra booking cannot be part-paid, so 50 has no home.
vi.mock('../../lib/supabase', () => ({ supabase: { from: () => ({ select: () => ({ eq: () => ({ then: (f) => f({ data: [] }) }) }) }), rpc: async () => ({ data: null }), auth: {} } }));
vi.mock('../../services/api', async (orig) => {
  const real = await orig();
  const quiet = Object.fromEntries(Object.keys(real).filter((k) => /^(fetch|get|search|resolve|apply)/.test(k)).map((k) => [k, vi.fn(async () => ({ data: null, error: null }))]));
  return { ...real, ...quiet };
});
vi.mock('../../lib/featureFlags', async (orig) => ({ ...(await orig()), MEMBERSHIP_ENABLED: false }));
vi.mock('../../contexts/OrgContext', () => ({ useOrg: () => ({ paymentMethods: ['Cash'], orgName: 'T', multiServiceBookings: false }) }));
vi.mock('../../contexts/BranchContext', () => ({ useBranch: () => ({ branchName: 'B' }) }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { role: 'manager' } }), useViewOnly: () => false }));
vi.mock('../../hooks/useIndustry', () => ({ useIndustry: () => ({ treatmentWord: 'Treatment', treatmentWordLower: 'treatment' }) }));

import PaymentModal from './PaymentModal';

const row = (bookingId, number) => ({ id: number, bookingId, bookingNumber: number, booking_number: number, service: 'Facial', base_amount: 100, discount_amount: 0, final_amount: 100, amountPaid: 0, status: 'Completed', paymentStatus: 'unpaid', customerName: 'Mira' });
const a = row('a', 'BK-0079');
const b = row('b', 'BK-0080');
const act2 = (fn) => act(async () => { fn(); });
const btn = (re) => [...document.querySelectorAll('button')].find((x) => re.test(x.textContent.trim()));
const setCash = (v) => act2(() => fireEvent.change(document.querySelector('input[aria-label="Cash amount"]'), { target: { value: String(v) } }));

describe('Collect refuses money no booking can take (ZNLY-691)', () => {
  afterEach(cleanup);
  it('150 over two 100 bookings: Collect is off with the line; at 100 it collects, and the receipt equals what was sent', async () => {
    const onConfirm = vi.fn(async () => ({ data: {}, error: null }));
    render(React.createElement(PaymentModal, { booking: a, addOnCandidates: [b], additionalBookings: [b], onConfirm, onClose: () => {} }));
    await waitFor(() => expect(document.querySelector('input[aria-label="Cash amount"]')).toBeTruthy());
    await setCash(150);
    await act2(() => fireEvent.click(btn(/^Leave as due$/)));
    const note = () => document.querySelector('[data-testid="checkout-unallocated"]')?.textContent || '';
    await waitFor(() => expect(note()).toMatch(/NPR 50 can't go on BK-0080/));
    expect(note()).toMatch(/Lower the amounts by NPR 50, or enter the full NPR 200/);
    expect(btn(/^Collect/).disabled).toBe(true);
    expect(onConfirm).not.toHaveBeenCalled();
    await setCash(100);
    await waitFor(() => expect(btn(/^Collect/).disabled).toBe(false));
    await act2(() => fireEvent.click(btn(/^Collect/)));
    await waitFor(() => expect(btn(/^Yes, collect$/)).toBeTruthy()); // ZNLY-566: the BoardUI checkout asks first
    await act2(() => fireEvent.click(btn(/^Yes, collect$/)));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    const sent = onConfirm.mock.calls[0][0];
    expect(sent.tenders.reduce((n, t) => n + t.amount, 0)).toBe(100);
    expect(sent.additionalAllocations).toEqual([]);
    await waitFor(() => expect(document.body.textContent).toMatch(/Paid NPR 100 · NPR 100 still to pay/));
  });
});
