// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';

// ZNLY-615: a line raised 1,500 -> 2,500 is reopened; Reset (back to the booked 1,500) must be a real, saveable change.
const edit = vi.hoisted(() => vi.fn(async () => ({ data: { changed: true }, error: null })));
vi.mock('../../services/api', () => ({
  fetchLineEditContext: async () => ({ data: { tiered: false, comboItems: [], lastEdit: { booked_price: 1500, new_base: 2500 }, userIdOf: {}, booking: { id: 'bk', service_id: 's', branch_id: 'br', therapist_id: 'A', booking_therapists: [], base_amount: 2500, discount_amount: 0, payments: [], date: '2026-12-10', start_time: '10:00:00', end_time: '11:00:00' } } }),
  fetchServicePriceForTherapist: async () => ({ data: null }),
  fetchTherapistUserId: async () => null,
  fetchTherapists: async () => ({ data: [] }),
  editCheckoutLine: edit,
}));
vi.mock('../../contexts/OrgContext', () => ({ useOrg: () => ({ allowStaffOverlap: true }) }));
vi.mock('../../hooks/useDayAvailability', () => ({ useDayAvailability: () => ({ ready: false, bookings: [], offById: {} }) }));
vi.mock('./StaffPicker', () => ({ useServiceEligibility: () => ({}) }));
vi.mock('./ModalShell', () => ({ default: ({ children }) => <div>{children}</div> }));
vi.mock('./CustomSelect', () => ({ default: ({ value }) => <span>{value}</span> }));

import EditLineSheet from './EditLineSheet';

describe('EditLineSheet Reset', () => {
  afterEach(cleanup);
  it('after a raise, Reset to the booked price enables Apply and saves that price', async () => {
    render(<EditLineSheet bookingId="bk" therapists={[{ id: 'A', name: 'Ann' }]} role="manager" onClose={() => {}} onSaved={() => {}} />);
    const apply = () => document.querySelector('[data-edit-line-apply]');
    fireEvent.click(await screen.findByText('Reset'));
    await waitFor(() => expect(apply().disabled).toBe(false));
    fireEvent.click(apply());
    await waitFor(() => expect(edit).toHaveBeenCalledTimes(1));
    expect(edit.mock.calls[0][0]).toMatchObject({ bookingId: 'bk', therapistIds: null, price: 1500 });
  });

  it('untouched, a reopened raised line has nothing to save', async () => {
    render(<EditLineSheet bookingId="bk" therapists={[{ id: 'A', name: 'Ann' }]} role="manager" onClose={() => {}} onSaved={() => {}} />);
    await screen.findByText('Reset');
    expect(document.querySelector('[data-edit-line-apply]').disabled).toBe(true);
  });
});

describe('EditLineSheet draft (New booking form)', () => {
  afterEach(cleanup);
  it('needs a reason, then hands price + reason back without saving', async () => {
    edit.mockClear();
    const onDraft = vi.fn();
    render(<EditLineSheet priceOnly role="manager" draft={{ name: 'Massage', listPrice: 1000, price: null, reason: '' }} onDraft={onDraft} onClose={() => {}} />);
    const apply = () => document.querySelector('[data-edit-line-apply]');
    await waitFor(() => expect(apply()).toBeTruthy());
    fireEvent.change(document.querySelector('[data-edit-line-price]'), { target: { value: '800' } });
    expect(apply().disabled).toBe(true);
    fireEvent.click(screen.getByText('Regular customer'));
    fireEvent.click(apply());
    expect(onDraft).toHaveBeenCalledWith({ price: '800', reason: 'Regular customer' });
    expect(edit).not.toHaveBeenCalled();
  });
  it('reopened, going back to the list price clears the change', async () => {
    const onDraft = vi.fn();
    render(<EditLineSheet priceOnly role="manager" draft={{ name: 'Massage', listPrice: 1000, price: 800, reason: 'Loyal guest' }} onDraft={onDraft} onClose={() => {}} />);
    expect(await screen.findByDisplayValue('Loyal guest')).toBeTruthy();
    fireEvent.click(screen.getByText('Reset'));
    fireEvent.click(document.querySelector('[data-edit-line-apply]'));
    expect(onDraft).toHaveBeenCalledWith({ price: '', reason: '' });
  });
});
