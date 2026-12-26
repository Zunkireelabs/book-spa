// @vitest-environment jsdom
// Booking panel layout: services (time, name, staff), Start all only for 2+, More details, then Total + Checkout for the balance only.
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { role: 'admin', id: 'u1' }, user: { id: 'u1' } }), useOptionalAuth: () => ({ profile: { role: 'admin', id: 'u1' }, user: { id: 'u1' } }) }));
vi.mock('../../contexts/BranchContext', () => ({ useBranch: () => ({ activeBranch: { id: 'b1', name: 'Thamel' }, branchId: 'b1' }) }));
vi.mock('../../contexts/OrgContext', () => ({ useOrg: () => ({ org: { id: 'o1', slug: 'nuad' }, paymentMethods: [], orgSettings: {}, staffLabel: 'Therapist', staffLabelPlural: 'Therapists' }) }));
vi.mock('../../hooks/useBlockOverlap', () => ({ useBlockOverlap: () => ({ message: null }), useDayBlocks: () => [] }));
vi.mock('../../hooks/useDayAvailability', () => ({ useDayAvailability: () => ({ ready: false, bookings: [], offById: {} }) }));

const row = (id, over = {}) => ({ id, booking_number: `BK-${id}`, status: 'Confirmed', payment_status: 'unpaid', date: '2099-01-05', start_time: '12:00:00', end_time: '12:30:00', base_amount: 1000, discount_amount: 0, final_amount: 1000, service_id: 's1', therapist_id: 't1', service: { name: `Svc ${id}`, duration_minutes: 30 }, therapist: { name: 'Tara' }, booking_therapists: [], payments: [], payment_refunds: [], ...over });
const state = { rows: [row('uuid-1')] };
vi.mock('../../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  getBookingPanel: vi.fn(async () => ({ data: { block: state.rows, related: [], siblings: [], due: { bookings: [] }, creator: null, referral: null, productSales: [], isFirstBooking: false, membership: null, memberCtx: {}, hasInvoice: false }, error: null })),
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
afterEach(() => { cleanup(); state.rows = [row('uuid-1')]; });

const mk = (over = {}) => ({
  id: 'BK-1', bookingId: 'uuid-1', customerId: 'c1', customerName: 'Aarya Kc', customerEmail: 'kc@example.com', customerPhone: '+9779800000089', service: 'Svc uuid-1', serviceId: 's1', duration: '30 min',
  date: '2099-01-05', time: '12:00', startTime: '12:00:00', endTime: '12:30:00', status: 'confirmed', paymentStatus: 'unpaid', baseAmount: 1000, discountAmount: 0, finalAmount: 1000,
  amountPaid: 0, amountDue: 1000, therapists: [{ id: 't1', name: 'Tara' }], therapist: { id: 't1', name: 'Tara' }, payments: [], isLocked: false, ...over,
});
const base = { isOpen: true, therapists: [{ id: 't1', name: 'Tara' }], rooms: [], services: [], userRole: 'admin', onClose: vi.fn(), variant: 'panel', onRefreshBooking: vi.fn(), onEditBooking: vi.fn(), onUpdateStatus: vi.fn(async () => ({ data: {} })) };
const before = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('booking panel layout', () => {
  it('single unpaid service: no Start all, no Change staff, no email; Checkout sits under the total, below More details', async () => {
    render(<Modal {...base} booking={mk()} />);
    const checkout = await screen.findByRole('button', { name: /^Checkout\s*NPR 1,000 left$/ });
    expect(screen.queryByRole('button', { name: 'Start all' })).toBeNull();
    expect(screen.getByRole('button', { name: 'View profile' })).toBeTruthy();
    fireEvent.click(screen.getByText('More details'));
    expect(screen.queryByText('kc@example.com')).toBeNull();
    expect(screen.getByText('Booking')).toBeTruthy();
    const total = screen.getByText('Total');
    expect(before(screen.getByText('More details'), total)).toBe(true);
    expect(before(total, checkout)).toBe(true);
    expect(before(screen.getByText('Svc uuid-1'), screen.getByText('More details'))).toBe(true);
    expect(screen.getByRole('button', { name: 'Start Svc uuid-1' })).toBeTruthy(); // the row's own next-step button
    expect(screen.queryByText('Change staff')).toBeNull();
  });

  it('two services: no Start all bar (each service has its own Start)', async () => {
    state.rows = [row('uuid-1'), row('uuid-2', { start_time: '12:30:00', end_time: '13:00:00' })];
    render(<Modal {...base} booking={mk()} />);
    expect(await screen.findByRole('button', { name: 'Start Svc uuid-2' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start all' })).toBeNull();
    expect(screen.getByRole('button', { name: /^Checkout\s*NPR 2,000 left$/ })).toBeTruthy();
  });

  it('part-paid: Checkout asks only for the balance', async () => {
    state.rows = [row('uuid-1', { payment_status: 'partial', payments: [{ id: 'p1', amount: 400 }] })];
    render(<Modal {...base} booking={mk({ paymentStatus: 'partial', amountPaid: 400, amountDue: 600, payments: [{ id: 'p1', amount: 400 }] })} />);
    expect(await screen.findByRole('button', { name: /^Checkout\s*NPR 600 left$/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Checkout\s*NPR 1,000 left$/ })).toBeNull();
  });

  it('fully paid: shows Paid and Correct as admin, no Checkout', async () => {
    state.rows = [row('uuid-1', { payment_status: 'paid', payments: [{ id: 'p1', amount: 1000 }] })];
    render(<Modal {...base} booking={mk({ paymentStatus: 'paid', amountPaid: 1000, amountDue: 0, payments: [{ id: 'p1', amount: 1000 }] })} />);
    expect(await screen.findByRole('button', { name: /Correct as admin/ })).toBeTruthy();
    expect(screen.getAllByText('Paid').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /^Checkout/ })).toBeNull();
    expect(screen.getByText('Total')).toBeTruthy(); // the total now sits in the footer, above the buttons
  });
});
