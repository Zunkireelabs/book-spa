// @vitest-environment jsdom
// ZNLY-566: two panel crashes (an undefined name in "More details" and in the restricted note's Cancel).
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const viewer = vi.hoisted(() => ({ profile: { role: 'admin', id: 'u1' } }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: viewer.profile, user: { id: 'u1' } }), useOptionalAuth: () => ({ profile: viewer.profile, user: { id: 'u1' } }) }));
vi.mock('../../contexts/BranchContext', () => ({ useBranch: () => ({ activeBranch: { id: 'b1', name: 'Thamel' }, branchId: 'b1' }) }));
vi.mock('../../contexts/OrgContext', () => ({ useOrg: () => ({ org: { id: 'o1', slug: 'nuad' }, paymentMethods: [], orgSettings: {}, staffLabel: 'Therapist', staffLabelPlural: 'Therapists' }) }));
vi.mock('../../hooks/useBlockOverlap', () => ({ useBlockOverlap: () => ({ message: null }), useDayBlocks: () => [] }));
vi.mock('../../hooks/useDayAvailability', () => ({ useDayAvailability: () => ({ ready: false, bookings: [], offById: {} }) }));

const rows = [{ id: 'uuid-1', booking_number: 'BK-1', status: 'Confirmed', payment_status: 'unpaid', date: '2026-11-22', start_time: '12:00:00', end_time: '14:00:00', base_amount: 8400, discount_amount: 0, final_amount: 8400, service_id: 's1', therapist_id: 't1', service: { name: 'ENERGISE BODY', duration_minutes: 120 }, therapist: { name: 'Susan' }, booking_therapists: [], payments: [], payment_refunds: [] }];
vi.mock('../../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  getBookingPanel: vi.fn(async () => ({ data: { block: rows, related: [], siblings: [], due: { bookings: [] }, creator: null, referral: null, productSales: [], isFirstBooking: false, membership: null, memberCtx: {}, hasInvoice: false }, error: null })),
  fetchRelatedUnpaidBookings: vi.fn(async () => ({ data: [] })),
  fetchGroupBookings: vi.fn(async () => ({ data: [] })),
  getCustomerOutstandingBalance: vi.fn(async () => ({ data: { bookings: [] } })),
  fetchMemberDiscountContext: vi.fn(async () => ({ data: null })),
  fetchDiscountApprovers: vi.fn(async () => ({ data: [] })),
}));
import { MemoryRouter } from 'react-router-dom';
import BookingActionModal from './BookingActionModal';

beforeAll(() => {
  globalThis.ResizeObserver = window.ResizeObserver = window.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  window.matchMedia = window.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  window.HTMLElement.prototype.scrollIntoView = window.HTMLElement.prototype.scrollIntoView || (() => {});
});
afterEach(cleanup);

const booking = {
  id: 'BK-1', bookingId: 'uuid-1', customerName: 'Anish', customerPhone: '+9779841000000', service: 'ENERGISE BODY', serviceId: 's1', duration: '120 min',
  date: '2026-11-22', time: '12:00', startTime: '12:00:00', endTime: '14:00:00', status: 'confirmed', paymentStatus: 'unpaid', baseAmount: 8400, discountAmount: 0, finalAmount: 8400,
  amountPaid: 0, amountDue: 8400, therapists: [{ id: 't1', name: 'Susan' }], therapist: { id: 't1', name: 'Susan' }, payments: [], isLocked: false,
};
const panel = (props) => render(<MemoryRouter><BookingActionModal isOpen booking={booking} therapists={booking.therapists} rooms={[]} services={[]} userRole="admin" onClose={vi.fn()} onRefreshBooking={vi.fn()} variant="panel" {...props} /></MemoryRouter>);

describe('booking panel crashes', () => {
  it('More details opens for a booking with "Referred by"', async () => {
    viewer.profile = { role: 'admin', id: 'u1' };
    panel({ booking: { ...booking, referredBy: 'Sita' } });
    await waitFor(() => expect(document.querySelector('[data-more-details]')).toBeTruthy());
    fireEvent.click(document.querySelector('[data-more-details]'));
    expect(screen.getByText('Referral')).toBeTruthy();
  });

  it("the restricted login's note Cancel leaves the note view", async () => {
    viewer.profile = { role: 'staff', id: 'u1', can_view_prices: false };
    panel({ userRole: 'staff', initialTab: 'note' });
    await waitFor(() => expect(document.querySelector('[data-restricted-notes]')).toBeTruthy());
    fireEvent.change(document.querySelector('[data-restricted-notes] textarea'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.querySelector('[data-note-only]')).toBeNull());
  });
});
