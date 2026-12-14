// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react';

// ZNLY-668 (prod, 11 Dec): an OFF org's checkout got a same-visit service twice (once from the visit rows, once from the related list),
// showed it twice, charged 797 instead of 448 and made two allocations to the one booking.
vi.mock('../../services/api', async (orig) => {
  const real = await orig();
  const quiet = Object.fromEntries(Object.keys(real).filter((k) => /^(fetch|get|search|resolve|apply)/.test(k)).map((k) => [k, vi.fn(async () => ({ data: null, error: null }))]));
  return { ...real, ...quiet };
});
vi.mock('../../lib/supabase', () => ({ supabase: { from: () => ({ select: () => ({ eq: () => ({ then: (f) => f({ data: [] }) }) }) }), rpc: async () => ({ data: null }) } }));
vi.mock('../../contexts/OrgContext', () => ({ useOrg: () => ({ paymentMethods: ['Cash'], orgName: 'T', multiServiceBookings: false }) }));
vi.mock('../../contexts/BranchContext', () => ({ useBranch: () => ({ branchName: 'B' }) }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { role: 'manager' } }), useViewOnly: () => false }));
vi.mock('../../hooks/useIndustry', () => ({ useIndustry: () => ({ treatmentWord: 'Treatment', treatmentWordLower: 'treatment' }) }));

import PaymentModal from './PaymentModal';

// BoardUI checkout asks "Collect NPR x by Cash?" first: pressing Collect opens it, "Yes, collect" submits.
const yesBtn = () => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Yes, collect');
const yes = async () => { await waitFor(() => expect(yesBtn()).toBeTruthy()); await act(async () => { fireEvent.click(yesBtn()); }); };
const row = (bookingId, number, service, price) => ({ id: number, bookingId, bookingNumber: number, booking_number: number, service, base_amount: price, discount_amount: 0, final_amount: price, amountPaid: 0, status: 'Confirmed', paymentStatus: 'unpaid' });
const lip = row('lip', 'BK-20261211-0020', 'Upper Lip', 99);
const brows = row('brows', 'BK-20261211-0019', 'Brows Shaping', 349);

describe('Checkout with a service passed twice (OFF org, same visit)', () => {
  afterEach(cleanup);

  it('lists it once, asks for 448 and pays each booking once', async () => {
    const onConfirm = vi.fn(async () => ({ data: {} }));
    // exactly what the host passed on prod: the sibling from payOrder AND again from relatedBookings
    render(React.createElement(PaymentModal, { booking: lip, addOnCandidates: [brows, brows], additionalBookings: [brows, brows], onConfirm, onClose: () => {} }));
    await waitFor(() => expect(document.body.textContent).toMatch(/448/));
    expect(document.body.textContent).not.toMatch(/797/);
    expect(screen.getAllByText(/Brows Shaping/).length).toBe(1);
    const collect = [...document.querySelectorAll('button')].find((b) => /^Collect/.test(b.textContent.trim()));
    await waitFor(() => expect(collect.disabled).toBe(false));
    await act(async () => { fireEvent.click(collect); }); await yes();
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    const { tenders, additionalAllocations } = onConfirm.mock.calls[0][0];
    expect(additionalAllocations.map((a) => a.bookingId)).toEqual(['brows']);
    expect(tenders.reduce((s, t) => s + t.amount, 0)).toBe(99);
    expect(additionalAllocations[0].tenders.reduce((s, t) => s + t.amount, 0)).toBe(349);
  });
});
