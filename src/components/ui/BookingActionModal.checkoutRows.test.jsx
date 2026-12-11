// @vitest-environment jsdom
// ZNLY-668 (prod, Sami's 11 Dec): an OFF org's checkout got the same-visit service twice (payOrder + the legacy related list) and a
// sibling cancelled while the panel was open stayed payable (the related list was only stored when relKey changed).
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';

vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { role: 'manager', id: 'u1' }, user: { id: 'u1' } }), useOptionalAuth: () => ({ profile: { role: 'manager', id: 'u1' }, user: { id: 'u1' } }) }));
vi.mock('../../contexts/BranchContext', () => ({ useBranch: () => ({ activeBranch: { id: 'b1', name: 'Lazimpat' }, branchId: 'b1' }) }));
vi.mock('../../contexts/OrgContext', () => ({ useOrg: () => ({ org: { id: 'o1', slug: 'sami' }, paymentMethods: ['Cash'], orgSettings: {}, staffLabel: 'Therapist', staffLabelPlural: 'Therapists', multiServiceBookings: false }) }));
vi.mock('../../hooks/useBlockOverlap', () => ({ useBlockOverlap: () => ({ message: null }), useDayBlocks: () => [] }));
vi.mock('../../hooks/useDayAvailability', () => ({ useDayAvailability: () => ({ ready: false, bookings: [], offById: {} }) }));
const seen = vi.hoisted(() => ({ props: null }));
vi.mock('./PaymentModal', () => ({ default: (p) => { seen.props = p; return <div data-testid="checkout" />; } }));

const raw = (id, number, name, price, status = 'Confirmed') => ({ id, booking_number: number, visit_id: 'v1', status, payment_status: 'unpaid', date: '2026-12-11', start_time: '10:00:00', end_time: '10:15:00', base_amount: price, discount_amount: 0, final_amount: price, service_id: id, therapist_id: 't1', service: { name, duration_minutes: 15 }, therapist: { name: 'Nilisha S.' }, booking_therapists: [], payments: [], payment_refunds: [] });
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
afterEach(() => { cleanup(); seen.props = null; });

const lip = raw('lip', 'BK-20261211-0020', 'Upper Lip', 99);
const booking = {
  id: 'BK-20261211-0020', bookingId: 'lip', visitId: 'v1', customerName: 'Rojina Ghimire', customerPhone: '+9779800000000', service: 'Upper Lip', serviceId: 'lip', duration: '15 min', serviceMinutes: 15,
  date: '2026-12-11', time: '10:00', startTime: '10:00:00', endTime: '10:15:00', status: 'confirmed', paymentStatus: 'unpaid', baseAmount: 99, discountAmount: 0, finalAmount: 99,
  amountPaid: 0, amountDue: 99, therapists: [{ id: 't1', name: 'Nilisha S.' }], therapist: { id: 't1', name: 'Nilisha S.' }, payments: [], isLocked: false,
};
const open = async (block, related) => {
  panel.data = { block, related, siblings: related, due: { bookings: [] }, creator: null, referral: null, productSales: [], isFirstBooking: false, membership: null, memberCtx: {}, hasInvoice: false };
  render(<MemoryRouter><BookingActionModal isOpen booking={booking} therapists={[{ id: 't1', name: 'Nilisha S.' }]} rooms={[]} services={[]} userRole="manager" onClose={() => {}} initialTab="details" variant="panel" onRefreshBooking={vi.fn()} onRecordPayment={vi.fn()} onGroupPaymentRecorded={vi.fn()} /></MemoryRouter>);
  await waitFor(() => expect(screen.getAllByText('Collect payment').some((b) => !b.closest('button')?.disabled)).toBe(true));
  fireEvent.click(screen.getAllByText('Collect payment').find((b) => !b.closest('button')?.disabled));
  await screen.findByTestId('checkout');
  return { add: seen.props.addOnCandidates.map((b) => b.bookingId), ticked: seen.props.additionalBookings.map((b) => b.bookingId) };
};

describe('checkout rows from the booking panel, OFF org (ZNLY-668)', () => {
  it('a same-visit service is offered once', async () => {
    const brows = raw('brows', 'BK-20261211-0019', 'Brows Shaping', 349);
    const { add, ticked } = await open([lip, brows], [brows]);
    expect(add).toEqual(['brows']);
    expect(ticked).toEqual(['brows']);
  });
  it('a sibling cancelled after the related list was read is never offered', async () => {
    const brows = raw('brows', 'BK-20261211-0019', 'Brows Shaping', 349);
    const { add, ticked } = await open([lip, { ...brows, status: 'Cancelled' }], [brows]); // stale related row, live block row says Cancelled
    expect(add).toEqual([]);
    expect(ticked).toEqual([]);
  });
});
