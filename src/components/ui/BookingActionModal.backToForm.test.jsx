// @vitest-environment jsdom
// ZNLY-668 part 2 (prod, Sami's 11 Dec): an OFF org's panel listed a service of THIS booking again under "Today's services" (and a paid one again under
// "Already paid for this customer today"). One clean list: today's OTHER bookings only. Every total of the Rojina visit (349 + 99) must be 448.
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';

const org = vi.hoisted(() => ({ multi: false }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { role: 'manager', id: 'u1' }, user: { id: 'u1' } }), useOptionalAuth: () => ({ profile: { role: 'manager', id: 'u1' }, user: { id: 'u1' } }) }));
vi.mock('../../contexts/BranchContext', () => ({ useBranch: () => ({ activeBranch: { id: 'b1', name: 'Lazimpat' }, branchId: 'b1' }) }));
vi.mock('../../contexts/OrgContext', () => ({ useOrg: () => ({ org: { id: 'o1', slug: 'sami' }, paymentMethods: ['Cash'], orgSettings: {}, staffLabel: 'Therapist', staffLabelPlural: 'Therapists', multiServiceBookings: org.multi }) }));
vi.mock('../../hooks/useBlockOverlap', () => ({ useBlockOverlap: () => ({ message: null }), useDayBlocks: () => [] }));
vi.mock('../../hooks/useDayAvailability', () => ({ useDayAvailability: () => ({ ready: false, bookings: [], offById: {} }) }));
const seen = vi.hoisted(() => ({ props: null }));
vi.mock('./PaymentModal', () => ({ default: (p) => { seen.props = p; return <div data-testid="checkout" />; } }));
const panel = vi.hoisted(() => ({ data: null }));
vi.mock('../../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  getBookingPanel: vi.fn(async () => ({ data: panel.data, error: null })),
  fetchMemberDiscountContext: vi.fn(async () => ({ data: null })),
  fetchDiscountApprovers: vi.fn(async () => ({ data: [] })),
}));
import { MemoryRouter } from 'react-router-dom';
import BookingActionModal from './BookingActionModal';

beforeAll(() => {
  window.ResizeObserver = window.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  globalThis.ResizeObserver = window.ResizeObserver;
  window.matchMedia = window.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  window.HTMLElement.prototype.scrollIntoView = window.HTMLElement.prototype.scrollIntoView || (() => {});
});
afterEach(() => { cleanup(); seen.props = null; org.multi = false; });

const raw = { id: 'a', booking_number: 'BK-1', visit_id: null, status: 'Pending', payment_status: 'unpaid', date: '2026-12-11', start_time: '16:00:00', end_time: '16:15:00', base_amount: 99, discount_amount: 0, final_amount: 99, service_id: 'a', therapist_id: 't1', service: { name: 'Upper Lip', duration_minutes: 15 }, therapist: { name: 'Nilisha S.' }, booking_therapists: [], payments: [], payment_refunds: [] };
const booking = { id: 'BK-1', bookingId: 'a', customerName: 'Rojina', customerPhone: '+9779800000000', service: 'Upper Lip', serviceId: 'a', duration: '15 min', date: '2026-12-11', time: '16:00', startTime: '16:00:00', endTime: '16:15:00', status: 'pending', paymentStatus: 'unpaid', baseAmount: 99, discountAmount: 0, finalAmount: 99, amountPaid: 0, amountDue: 99, therapists: [{ id: 't1', name: 'Nilisha S.' }], therapist: { id: 't1', name: 'Nilisha S.' }, payments: [], isLocked: false };
const go = async (extra) => {
  panel.data = { block: [raw], related: [], siblings: [], due: { bookings: [] }, creator: null, referral: null, productSales: [], isFirstBooking: false, membership: null, memberCtx: {}, hasInvoice: false };
  const onClose = vi.fn(); const onEditForm = vi.fn();
  render(<MemoryRouter><BookingActionModal isOpen booking={booking} therapists={[{ id: 't1', name: 'Nilisha S.' }]} rooms={[]} services={[]} userRole="manager" onClose={onClose} onEditForm={onEditForm} onEditBooking={vi.fn()} onUpdateStatus={vi.fn()} variant="panel" onRefreshBooking={vi.fn()} {...extra} /></MemoryRouter>);
  await waitFor(() => expect(document.body.textContent).toMatch(/Upper Lip/));
  return { onClose, onEditForm };
};
describe('Back on a booking just created from the form', () => {
  it('reopens the form instead of closing', async () => {
    const { onClose, onEditForm } = await go({ backToForm: true });
    fireEvent.click(document.querySelector('[data-panel-back]'));
    expect(onEditForm).toHaveBeenCalled(); expect(onClose).not.toHaveBeenCalled();
  });
  it('still closes for a booking opened from the calendar', async () => {
    const { onClose, onEditForm } = await go({});
    fireEvent.click(document.querySelector('[data-panel-back]'));
    expect(onClose).toHaveBeenCalled(); expect(onEditForm).not.toHaveBeenCalled();
  });
});
