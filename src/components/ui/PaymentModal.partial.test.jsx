// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, waitFor, act, cleanup } from '@testing-library/react';

// ZNLY-691: some tenders were recorded and a later one was refused (price changed): the screen says what was saved, what was NOT recorded and the balance now.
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

// ZNLY-566: the BoardUI checkout asks "Collect NPR x by Cash?" first: pressing Collect opens it, "Yes, collect" submits.
const yesBtn = () => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Yes, collect');
const yes = async () => { await waitFor(() => expect(yesBtn()).toBeTruthy()); await act(async () => { fireEvent.click(yesBtn()); }); };
import { plainError, fetchPayMoney, fetchMemberDiscountContext } from '../../services/api';

const row = (bookingId, number, price) => ({ id: number, bookingId, bookingNumber: number, booking_number: number, service: 'Facial', base_amount: price, discount_amount: 0, final_amount: price, amountPaid: 0, status: 'Confirmed', paymentStatus: 'unpaid' });
const main = row('main', 'BK-20261214-0001', 100);

const collectWith = async (error, extra = {}) => {
  const onConfirm = vi.fn(async () => ({ error }));
  const onStale = vi.fn();
  render(React.createElement(PaymentModal, { booking: main, addOnCandidates: [], additionalBookings: [], onConfirm, onClose: () => {}, onStale, ...extra }));
  const collect = () => [...document.querySelectorAll('button')].find((b) => /^Collect/.test(b.textContent.trim()));
  await waitFor(() => expect(collect().disabled).toBe(false));
  await act(async () => { fireEvent.click(collect()); }); await yes();
  await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
  return { onConfirm, onStale };
};
const priceChanged = (saved) => ({ ...plainError({ code: 'PRICE_CHANGED', message: 'PRICE_CHANGED: The price changed while you were paying. Check the new total and pay again.' }), ...(saved ? { saved } : {}) });

describe('Checkout refused after part of the payment was recorded (ZNLY-691)', () => {
  afterEach(cleanup);
  it('saved > 0: the partly-collected screen shows what was saved and what was NOT recorded, and the host re-reads', async () => {
    fetchPayMoney.mockImplementation(async () => ({ main: { amountDue: 70 } }));
    const { onStale } = await collectWith(priceChanged(40));
    await waitFor(() => expect(document.querySelector('[aria-label="Payment only partly collected"]')).toBeTruthy());
    const text = document.body.textContent;
    expect(text).toContain('Paid NPR 40');
    expect(text).toContain('Not recorded: BK-20261214-0001');
    expect(text).toContain('NPR 70 still to pay'); // the CURRENT balance, not the refused 60
    await waitFor(() => expect(onStale).toHaveBeenCalled());
  });
  it('saved > 0 and the balance read fails: it says the balance could not be checked', async () => {
    fetchPayMoney.mockImplementation(async () => { throw new Error('down'); });
    await collectWith(priceChanged(40));
    await waitFor(() => expect(document.body.textContent).toContain('NPR 60 not recorded, current balance could not be checked'));
  });
  it('the host re-read FAILED: Collect stays off with a Retry, and the line is not treated as fresh; a good retry re-enables it', async () => {
    fetchMemberDiscountContext.mockImplementation(async () => ({ data: {} })); // the member re-read is not what this case is about
    const onStale = vi.fn().mockRejectedValueOnce(new Error('read failed')).mockResolvedValue(undefined);
    await collectWith(priceChanged(0), { onStale });
    await waitFor(() => expect(document.querySelector('[data-testid="read-failed"]')).toBeTruthy());
    const collect = () => [...document.querySelectorAll('button')].find((b) => /^Collect/.test(b.textContent.trim()));
    expect(collect().disabled).toBe(true);
    await act(async () => { fireEvent.click([...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Retry')); });
    await waitFor(() => expect(onStale).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(document.querySelector('[data-testid="read-failed"]')).toBeNull());
    await waitFor(() => expect(collect().disabled).toBe(false));
  });
  it('saved = 0: the plain refusal, no receipt', async () => {
    const { onStale } = await collectWith(priceChanged(0));
    await waitFor(() => expect(document.body.textContent).toContain('The price changed while you were paying. Check the new total and pay again.'));
    expect(document.querySelector('[aria-label="Payment only partly collected"]')).toBeNull();
    expect(document.querySelector('[aria-label="Payment collected"]')).toBeNull();
    expect(onStale).toHaveBeenCalled();
  });
  it('ZNLY-691 membership answer lost: the screen says it is NOT confirmed, never "Not recorded", and the host re-reads', async () => {
    fetchPayMoney.mockImplementation(async () => ({ main: { amountDue: 100 } }));
    const { onStale } = await collectWith({ ...plainError({ message: 'Failed to fetch' }), unconfirmed: 100 });
    await waitFor(() => expect(document.querySelector('[aria-label="Payment only partly collected"]')).toBeTruthy());
    const text = document.body.textContent;
    expect(text).toContain("We couldn't confirm the membership payment. Check payment history before collecting again.");
    expect(text).toContain('NPR 100 membership payment not confirmed');
    expect(text).not.toContain('Not recorded');
    expect(text).not.toContain('still to pay'); // the balance may already hold the debit
    expect(text).not.toContain('Wallet balance now'); // the wallet after this payment is not known
    expect([...document.querySelectorAll('button')].some((b) => /^Collect/.test(b.textContent.trim()))).toBe(false); // nothing to collect until the panel reloads
    await waitFor(() => expect(onStale).toHaveBeenCalled());
  });
  it('ZNLY-691 earlier tenders saved + membership unconfirmed: saved stays paid, the rest is listed apart', async () => {
    fetchPayMoney.mockImplementation(async () => ({ main: { amountDue: 60 } }));
    await collectWith({ ...plainError({ message: 'Failed to fetch' }), saved: 40, unconfirmed: 60 });
    await waitFor(() => expect(document.body.textContent).toContain('Paid NPR 40'));
    expect(document.body.textContent).toContain('NPR 60 membership payment not confirmed');
    expect(document.body.textContent).not.toContain('Not recorded');
  });
  it('ZNLY-691 a definitive refusal after saved tenders keeps "Not recorded" (no unconfirmed wording)', async () => {
    fetchPayMoney.mockImplementation(async () => ({ main: { amountDue: 60 } }));
    await collectWith({ ...plainError({ code: 'P0001', message: 'insufficient wallet balance' }), saved: 40 });
    await waitFor(() => expect(document.body.textContent).toContain('Not recorded: BK-20261214-0001'));
    expect(document.body.textContent).not.toContain("couldn't confirm");
  });
});
