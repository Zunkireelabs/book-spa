// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

// ZNLY-615: a fast B -> C switch on a tiered service must never show or save B's price for C.
const pending = {};
vi.mock('../../services/api', () => ({
  fetchLineEditContext: async () => ({ data: { tiered: true, comboItems: [], lastEdit: null, userIdOf: {}, booking: { id: 'bk', service_id: 's', branch_id: 'br', therapist_id: 'A', booking_therapists: [], base_amount: 1000, discount_amount: 0, payments: [], date: '2026-12-10', start_time: '10:00:00', end_time: '11:00:00' } } }),
  fetchServicePriceForTherapist: (_s, id) => new Promise((res) => { pending[id] = res; }),
  fetchTherapistUserId: async () => null,
  fetchTherapists: async () => ({ data: [] }),
  editCheckoutLine: vi.fn(),
}));
vi.mock('../../contexts/OrgContext', () => ({ useOrg: () => ({ allowStaffOverlap: true }) }));
vi.mock('../../hooks/useDayAvailability', () => ({ useDayAvailability: () => ({ ready: false, bookings: [], offById: {} }) }));
vi.mock('./StaffPicker', () => ({ useServiceEligibility: () => ({}) }));
vi.mock('../../utils/staffFit', async (orig) => ({ ...(await orig()), eligibleFor: () => ({ ok: true }) }));
vi.mock('./ModalShell', () => ({ default: ({ children }) => <div>{children}</div> }));
vi.mock('./CustomSelect', () => ({ default: ({ value, options, onChange }) => (
  <select data-testid="staff" value={value} onChange={(e) => onChange(e.target.value)}>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
) }));

import EditLineSheet from './EditLineSheet';

describe('EditLineSheet tier quote', () => {
  it('keeps Apply off until the quote for the CURRENT main person arrives', async () => {
    const staff = [{ id: 'A', name: 'Ann' }, { id: 'B', name: 'Bo' }, { id: 'C', name: 'Cy' }];
    render(<EditLineSheet bookingId="bk" therapists={staff} role="manager" onClose={() => {}} />);
    const sel = (await screen.findAllByTestId('staff'))[0];
    fireEvent.change(sel, { target: { value: 'B' } });
    await waitFor(() => expect(pending.B).toBeTruthy());
    await act(async () => { pending.B({ data: 1500 }); });
    const apply = () => document.querySelector('[data-edit-line-apply]');
    await waitFor(() => expect(apply().disabled).toBe(false));
    fireEvent.change(screen.getAllByTestId('staff')[0], { target: { value: 'C' } });
    await waitFor(() => expect(pending.C).toBeTruthy());
    expect(apply().disabled).toBe(true);            // C's price is still loading
    expect(document.body.textContent).not.toMatch(/Bo's price/);
    await act(async () => { pending.C({ data: 2000 }); });
    await waitFor(() => expect(apply().disabled).toBe(false));
    expect(document.body.textContent).toMatch(/Cy's price/);
    expect(document.body.textContent).toMatch(/2,000/);
  });
});
