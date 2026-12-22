// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react';

// ZNLY-615: after a line edit the checkout must never show or take the OLD amount, even when the re-read fails,
// and the member discount read for the old price must not survive the edit.
const api = vi.hoisted(() => ({ fetchBookingById: vi.fn(), fetchMemberDiscountContext: vi.fn(), savedFinal: 2000 }));
vi.mock('../../services/api', async (orig) => {
  const real = await orig();
  const quiet = Object.fromEntries(Object.keys(real).filter((k) => /^(fetch|get|search|resolve|apply)/.test(k)).map((k) => [k, vi.fn(async () => ({ data: null, error: null }))]));
  return { ...real, ...quiet, fetchBookingById: api.fetchBookingById, fetchMemberDiscountContext: api.fetchMemberDiscountContext };
});
vi.mock('../../lib/supabase', () => ({ supabase: { from: () => ({ select: () => ({ eq: () => ({ then: (f) => f({ data: [] }) }) }) }), rpc: async () => ({ data: null }) } }));
vi.mock('../../lib/featureFlags', async (orig) => ({ ...(await orig()), MEMBERSHIP_ENABLED: true }));
vi.mock('../../contexts/OrgContext', () => ({ useOrg: () => ({ paymentMethods: ['Cash'], orgName: 'T', multiServiceBookings: false }) }));
vi.mock('../../contexts/BranchContext', () => ({ useBranch: () => ({ branchName: 'B' }) }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { role: 'manager' } }), useViewOnly: () => false }));
vi.mock('../../hooks/useIndustry', () => ({ useIndustry: () => ({ treatmentWord: 'Treatment', treatmentWordLower: 'treatment' }) }));
vi.mock('./EditLineSheet', () => ({ default: ({ onSaved }) => (
  <button onClick={() => onSaved({ result: { changed: true, base_amount: api.savedFinal, discount_amount: 0, final_amount: api.savedFinal, already_paid: 0 } })}>save-edit</button>
) }));

import PaymentModal from './PaymentModal';

// ZNLY-566: the BoardUI checkout asks "Collect NPR x by Cash?" first: pressing Collect opens it, "Yes, collect" submits.
const yesBtn = () => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Yes, collect');
const yes = async () => { await waitFor(() => expect(yesBtn()).toBeTruthy()); await act(async () => { fireEvent.click(yesBtn()); }); };

const booking = { bookingId: 'bk1', id: 'BK-1', service_name: 'Massage', service: { name: 'Massage' }, base_amount: 1500, final_amount: 1500, discount_amount: 0, amountDue: 1500, paymentStatus: 'unpaid', status: 'Confirmed', customer_name: 'G' };
const memberCtx = { bk1: { booking: { id: 'bk1', status: 'Confirmed', isLocked: false, paymentStatus: 'unpaid', baseAmount: 1500, discountAmount: 300, discountStatus: 'approved', discountReason: 'Gold member · 20% spa', memberDiscount: 'applied', amountPaid: 0, finalAmount: 1200, serviceCategory: 'spa' }, membership: { balance: 5000, activationDate: '2026-01-01', expiryDate: '2099-01-01', tierName: 'Gold', tierDiscountRules: { spa: 20 } } } };

const open = () => render(React.createElement(PaymentModal, { booking, lineEdit: {}, onConfirm: vi.fn(), onClose: () => {} })) // createElement: the every-host-saves-products guard scans for the JSX tag;
const pencil = () => document.querySelector('[data-edit-line-pencil]');

describe('PaymentModal after a line edit', () => {
  afterEach(cleanup);
  beforeEach(() => { vi.clearAllMocks(); api.savedFinal = 2000; api.fetchMemberDiscountContext.mockResolvedValue({ data: {} }); });

  it('shows the committed amount at once and blocks Collect while the re-read has failed', async () => {
    api.fetchBookingById.mockResolvedValue({ data: null, error: new Error('offline') });
    open();
    fireEvent.click(pencil());
    await act(async () => { fireEvent.click(await screen.findByText('save-edit')); });
    expect(await screen.findByTestId('line-refresh-failed')).toBeTruthy();
    expect(document.body.textContent).toMatch(/2,000/);
    expect(document.body.textContent).not.toMatch(/1,500/);
    const collect = [...document.querySelectorAll('button')].find((b) => /Collect|Leave NPR/.test(b.textContent));
    expect(collect.disabled).toBe(true);
    // retry succeeds: unblocked
    api.fetchBookingById.mockResolvedValue({ data: { id: 'bk1', base_amount: 2000, discount_amount: 0, final_amount: 2000, discount_reason: null, payments: [] } });
    await act(async () => { fireEvent.click(screen.getByText('Retry')); });
    await waitFor(() => expect(screen.queryByTestId('line-refresh-failed')).toBeNull());
  });

  it('drops the member saving read for the old price at once, then recomputes it', async () => {
    api.fetchMemberDiscountContext.mockResolvedValueOnce({ data: memberCtx });
    api.fetchBookingById.mockResolvedValue({ data: { id: 'bk1', base_amount: 2000, discount_amount: 0, final_amount: 2000, discount_reason: null, payments: [] } });
    open();
    await waitFor(() => expect(document.body.textContent).toMatch(/Member saves NPR 300/));
    let release;
    api.fetchMemberDiscountContext.mockReturnValue(new Promise((res) => { release = res; }));
    fireEvent.click(pencil());
    await act(async () => { fireEvent.click(await screen.findByText('save-edit')); });
    expect(api.fetchMemberDiscountContext).toHaveBeenCalledTimes(2);
    expect(document.body.textContent).not.toMatch(/Member saves NPR 300/);   // no stale 300 while the new read is in flight
    await act(async () => { release({ data: { bk1: { ...memberCtx.bk1, booking: { ...memberCtx.bk1.booking, baseAmount: 2000, discountAmount: 0, discountReason: null, memberDiscount: null, finalAmount: 2000 } } } }); });
    await waitFor(() => expect(document.body.textContent).toMatch(/Member saves NPR 400/));   // 20% of the new 2,000
  });

  it('ZNLY-691: after a line edit 100 → 80 through the sheet, Collect names 80 as the price it showed', async () => {
    api.savedFinal = 80;
    api.fetchBookingById.mockResolvedValue({ data: { id: 'bk1', base_amount: 80, discount_amount: 0, final_amount: 80, discount_reason: null, payments: [] } });
    const onConfirm = vi.fn(async () => ({ data: {}, error: null }));
    render(React.createElement(PaymentModal, { booking: { ...booking, base_amount: 100, final_amount: 100, amountDue: 100 }, lineEdit: {}, onConfirm, onClose: () => {} }));
    fireEvent.click(pencil());
    await act(async () => { fireEvent.click(await screen.findByText('save-edit')); });
    const collect = () => [...document.querySelectorAll('button')].find((b) => /^Collect/.test(b.textContent.trim()));
    await waitFor(() => expect(collect() && collect().disabled).toBe(false));
    await act(async () => { fireEvent.click(collect()); }); await yes();
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    expect(onConfirm.mock.calls[0][0].expectedFinals.bk1).toBe(80);
  });

  it('ZNLY-691: a host with no hostReadSeq: after a PRICE_CHANGED refusal and its re-read, the saved line-edit overlay does not bring the old 80 back (price restored to 100 elsewhere)', async () => {
    api.savedFinal = 80;
    api.fetchBookingById.mockResolvedValue({ data: { id: 'bk1', base_amount: 80, discount_amount: 0, final_amount: 80, discount_reason: null, payments: [] } });
    const { plainError } = await import('../../services/api');
    const onConfirm = vi.fn()
      .mockResolvedValueOnce({ error: plainError({ code: 'P0001', message: 'PRICE_CHANGED: The price changed while you were paying. Check the new total and pay again.' }) })
      .mockResolvedValue({ data: {}, error: null });
    let finishRead; const onStale = vi.fn(() => new Promise((r) => { finishRead = r; })); // the host's own async re-read, finished by the test: it hands back 100 (the same price the edit started from)
    render(React.createElement(PaymentModal, { booking: { ...booking, base_amount: 100, final_amount: 100, amountDue: 100 }, lineEdit: {}, onConfirm, onStale, onClose: () => {} }));
    fireEvent.click(pencil());
    await act(async () => { fireEvent.click(await screen.findByText('save-edit')); });
    const collect = () => [...document.querySelectorAll('button')].find((b) => /^Collect/.test(b.textContent.trim()));
    await waitFor(() => expect(collect() && collect().disabled).toBe(false));
    await act(async () => { fireEvent.click(collect()); }); await yes();
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onStale).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.body.textContent).toMatch(/Reading the latest amounts/)); // (i) Collect waits for the host's re-read, like the booking panel
    expect(collect().disabled).toBe(true);
    await act(async () => { finishRead(); });
    await waitFor(() => expect(document.body.textContent).not.toMatch(/Reading the latest amounts/)); // ... and is back once it has finished
    expect(document.body.textContent).toMatch(/Amount due\s*NPR\s*100/); // (ii) the amount due is the re-read 100, not the overlay's 80
  });
});
