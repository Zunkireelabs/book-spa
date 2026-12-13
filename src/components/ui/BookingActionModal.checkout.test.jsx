// @vitest-environment jsdom
// ZNLY-566 checkout fixes: opening Checkout on a waiting booking asks first (never confirms by itself) and shows the real amount;
// a saved staff change leaves nothing "unsaved" behind.
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { role: 'admin', id: 'u1' }, user: { id: 'u1' } }), useOptionalAuth: () => ({ profile: { role: 'admin', id: 'u1' }, user: { id: 'u1' } }) }));
vi.mock('../../contexts/BranchContext', () => ({ useBranch: () => ({ activeBranch: { id: 'b1', name: 'Thamel' }, branchId: 'b1' }) }));
vi.mock('../../contexts/OrgContext', () => ({ useOrg: () => ({ org: { id: 'o1', slug: 'nuad' }, paymentMethods: [], orgSettings: {}, staffLabel: 'Therapist', staffLabelPlural: 'Therapists' }) }));
vi.mock('../../hooks/useBlockOverlap', () => ({ useBlockOverlap: () => ({ message: null }), useDayBlocks: () => [] }));
vi.mock('../../hooks/useDayAvailability', () => ({ useDayAvailability: () => ({ ready: false, bookings: [], offById: {} }) }));

const state = { status: 'Pending' };
vi.mock('../../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  getBookingPanel: vi.fn(async () => ({ data: { block: [{ id: 'uuid-1', booking_number: 'BK-1', status: state.status, payment_status: 'unpaid', date: '2099-01-05', start_time: '12:00:00', end_time: '13:30:00', base_amount: 3000, discount_amount: 0, final_amount: 3000, service_id: 's1', therapist_id: 't1', service: { name: 'Lash Extensions', duration_minutes: 90 }, therapist: { name: 'Tara' }, booking_therapists: [], payments: [], payment_refunds: [] }], related: [], siblings: [], due: { bookings: [] }, creator: null, referral: null, productSales: [], isFirstBooking: false, membership: null, memberCtx: {}, hasInvoice: false }, error: null })),
  fetchRelatedUnpaidBookings: vi.fn(async () => ({ data: [] })),
  fetchGroupBookings: vi.fn(async () => ({ data: [] })),
  getCustomerOutstandingBalance: vi.fn(async () => ({ data: { bookings: [] } })),
  fetchMemberDiscountContext: vi.fn(async () => ({ data: null })),
  fetchDiscountApprovers: vi.fn(async () => ({ data: [] })),
}));
import { MemoryRouter } from 'react-router-dom';
import BookingActionModal from './BookingActionModal';
const Modal = (props) => <MemoryRouter><BookingActionModal {...props} /></MemoryRouter>;

beforeAll(() => {
  window.ResizeObserver = window.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  globalThis.ResizeObserver = window.ResizeObserver;
  window.matchMedia = window.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  window.HTMLElement.prototype.scrollIntoView = window.HTMLElement.prototype.scrollIntoView || (() => {});
});
afterEach(() => { cleanup(); state.status = 'Pending'; });

const mk = (over = {}) => ({
  id: 'BK-1', bookingId: 'uuid-1', customerName: 'Aarya Pandit', customerPhone: '+9779841000000', service: 'Lash Extensions', serviceId: 's1', duration: '90 min',
  date: '2099-01-05', time: '12:00', startTime: '12:00:00', endTime: '13:30:00', status: 'pending', paymentStatus: 'unpaid', baseAmount: 3000, discountAmount: 0, finalAmount: 3000,
  amountPaid: 0, amountDue: 3000, therapists: [{ id: 't1', name: 'Tara' }], therapist: { id: 't1', name: 'Tara' }, payments: [], isLocked: false, ...over,
});
const base = { isOpen: true, therapists: [{ id: 't1', name: 'Tara' }, { id: 't2', name: 'Sami' }], rooms: [], services: [], userRole: 'admin', onClose: vi.fn(), variant: 'panel', onRefreshBooking: vi.fn() };

describe('Checkout on a waiting booking', () => {
  it('shows the real amount, asks before confirming, and only "Confirm & checkout" confirms', async () => {
    const onUpdateStatus = vi.fn(async () => ({ data: {} }));
    render(<Modal {...base} booking={mk()} onUpdateStatus={onUpdateStatus} />);
    const btn = await screen.findByRole('button', { name: /^Checkout\s*NPR 3,000 left$/ });
    fireEvent.click(btn);
    expect(onUpdateStatus).not.toHaveBeenCalled(); // opening Checkout alone changes nothing
    expect(screen.getByRole('alertdialog', { name: 'Confirm before checkout' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(onUpdateStatus).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^Checkout\s*NPR 3,000 left$/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm & checkout' }));
    await waitFor(() => expect(onUpdateStatus).toHaveBeenCalledWith('uuid-1', 'confirmed', undefined, expect.anything()));
  });
});

describe('unsaved-changes guard after a save', () => {
  it('closing after the saved staff changed (Save assignment + refresh) does not ask to discard', async () => {
    const onClose = vi.fn();
    state.status = 'Confirmed';
    const { rerender } = render(<Modal {...base} onClose={onClose} booking={mk({ status: 'confirmed' })} />);
    await screen.findAllByRole('button', { name: 'Close' });
    // The panel's parent refreshes the booking after "Save assignment": same booking, new saved staff.
    rerender(<Modal {...base} onClose={onClose} booking={mk({ status: 'confirmed', therapists: [{ id: 't2', name: 'Sami' }], therapist: { id: 't2', name: 'Sami' } })} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]);
    expect(screen.queryByText('Discard unsaved changes?')).toBeNull();
    expect(onClose).toHaveBeenCalled();
  });
});
