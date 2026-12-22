// @vitest-environment jsdom
// ZNLY-624: the Length −5/+5 stepper hides on desktop/tablet only when the panel is opened from the calendar (drag exists there). In the BoardUI panel it sits in the service row's ⋮ menu.
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';

vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { role: 'staff', id: 'u1' }, user: { id: 'u1' } }), useOptionalAuth: () => ({ profile: { role: 'staff', id: 'u1' }, user: { id: 'u1' } }) }));
vi.mock('../../contexts/BranchContext', () => ({ useBranch: () => ({ activeBranch: { id: 'b1', name: 'Thamel' }, branchId: 'b1' }) }));
vi.mock('../../contexts/OrgContext', () => ({ useOrg: () => ({ org: { id: 'o1', slug: 'nuad' }, paymentMethods: [], orgSettings: {}, staffLabel: 'Therapist', staffLabelPlural: 'Therapists', canExtend: true }) }));
vi.mock('../../hooks/useBlockOverlap', () => ({ useBlockOverlap: () => ({ message: null }), useDayBlocks: () => [] }));
vi.mock('../../hooks/useDayAvailability', () => ({ useDayAvailability: () => ({ ready: false, bookings: [], offById: {} }) }));

const rows = [{ id: 'uuid-1', booking_number: 'BK-1', status: 'Confirmed', payment_status: 'unpaid', date: '2026-11-22', start_time: '12:00:00', end_time: '14:00:00', base_amount: 8400, discount_amount: 0, final_amount: 8400, service_id: 's1', therapist_id: 't1', service: { name: 'ENERGISE BODY', duration_minutes: 120 }, therapist: { name: 'Susan Nagarkoti' }, booking_therapists: [], payments: [], payment_refunds: [] }];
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
  window.ResizeObserver = window.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  globalThis.ResizeObserver = window.ResizeObserver;
  window.matchMedia = window.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  window.HTMLElement.prototype.scrollIntoView = window.HTMLElement.prototype.scrollIntoView || (() => {});
});
afterEach(cleanup);

const booking = {
  id: 'BK-1', bookingId: 'uuid-1', customerName: 'Anish Balami', customerPhone: '+9779841000000', service: 'ENERGISE BODY', serviceId: 's1', duration: '120 min', serviceMinutes: 120,
  date: '2026-11-22', time: '12:00', startTime: '12:00:00', endTime: '14:00:00', status: 'confirmed', paymentStatus: 'unpaid', baseAmount: 8400, discountAmount: 0, finalAmount: 8400,
  amountPaid: 0, amountDue: 8400, therapists: [{ id: 't1', name: 'Susan Nagarkoti' }], therapist: { id: 't1', name: 'Susan Nagarkoti' }, payments: [], isLocked: false,
};
const base = { isOpen: true, booking, therapists: [{ id: 't1', name: 'Susan Nagarkoti' }], rooms: [], services: [], userRole: 'staff', onClose: vi.fn(), initialTab: 'details', variant: 'panel', onRefreshBooking: vi.fn() };
const show = (width, props) => { window.innerWidth = width; render(<MemoryRouter><BookingActionModal {...base} {...props} /></MemoryRouter>); };
// BoardUI design: the stepper lives in the service row's ⋮ menu, so open it first.
const stepper = () => document.querySelector('[data-length-controls]');
const openRowMenu = async () => { fireEvent.click(await screen.findByLabelText('Actions for ENERGISE BODY')); };

describe('Length stepper (ZNLY-624)', () => {
  it('from the calendar at 1024: hidden', async () => { // ZNLY-624 stays as on stage: drag exists there
    show(1024, { hasDragLength: true });
    await screen.findByText('Anish Balami');
    await waitFor(() => expect(document.querySelector('[data-booking-block]')).toBeTruthy());
    const menu = screen.queryByLabelText('Actions for ENERGISE BODY'); if (menu) fireEvent.click(menu);
    expect(stepper()).toBeNull();
  });
  it('from the calendar at 390: shown', async () => {
    show(390, { hasDragLength: true });
    await openRowMenu();
    await waitFor(() => expect(stepper()).toBeTruthy());
  });
  it('from a list at 1024: shown', async () => {
    show(1024, { hasDragLength: false });
    await openRowMenu();
    await waitFor(() => expect(stepper()).toBeTruthy());
  });
  it('from the calendar at 1024 on a touch screen (coarse pointer): shown', async () => {
    const orig = window.matchMedia;
    window.matchMedia = (q) => ({ matches: q.includes('pointer: coarse'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
    try {
      show(1024, { hasDragLength: true });
      await openRowMenu();
      await waitFor(() => expect(stepper()).toBeTruthy());
    } finally { window.matchMedia = orig; }
  });
});
