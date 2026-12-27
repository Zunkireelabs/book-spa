// @vitest-environment jsdom
// Fitness: a booking that is a spot in a class changes only from its class.
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const t = vi.hoisted(() => ({ industryType: 'fitness', spot: vi.fn() }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { role: 'manager', id: 'u1' }, user: { id: 'u1' } }), useOptionalAuth: () => ({ profile: { role: 'manager', id: 'u1' }, user: { id: 'u1' } }) }));
vi.mock('../../contexts/BranchContext', () => ({ useBranch: () => ({ activeBranch: { id: 'b1', name: 'Thamel' }, branchId: 'b1' }) }));
vi.mock('../../contexts/OrgContext', () => ({ useOrg: () => ({ org: { id: 'o1', slug: 'flow' }, industryType: t.industryType, paymentMethods: [], orgSettings: {}, staffLabel: 'Instructor', staffLabelPlural: 'Instructors', canExtend: true }) }));
vi.mock('../../hooks/useBlockOverlap', () => ({ useBlockOverlap: () => ({ message: null }), useDayBlocks: () => [] }));
vi.mock('../../hooks/useDayAvailability', () => ({ useDayAvailability: () => ({ ready: false, bookings: [], offById: {} }) }));
const rows = [{ id: 'uuid-1', booking_number: 'BK-1', status: 'Confirmed', payment_status: 'unpaid', date: '2026-11-22', start_time: '07:00:00', end_time: '08:00:00', base_amount: 800, discount_amount: 0, final_amount: 800, service_id: 's1', therapist_id: null, service: { name: 'Mat Pilates', duration_minutes: 60 }, therapist: null, payments: [] }];
vi.mock('../../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  fetchClassSpot: t.spot,
  getBookingPanel: vi.fn(async () => ({ data: { block: rows, related: [], siblings: [], due: { bookings: [] }, creator: null, referral: null, productSales: [], isFirstBooking: false, membership: null, memberCtx: {}, hasInvoice: false }, error: null })),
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
beforeEach(() => { t.industryType = 'fitness'; t.spot.mockReset(); });
afterEach(cleanup);

const booking = { id: 'BK-1', bookingId: 'uuid-1', customerName: 'Asha Rai', customerPhone: '+9779841000000', service: 'Mat Pilates', serviceId: 's1', duration: '60 min', serviceMinutes: 60, date: '2026-11-22', time: '07:00',
  startTime: '07:00:00', endTime: '08:00:00', status: 'confirmed', paymentStatus: 'unpaid', baseAmount: 800, discountAmount: 0, finalAmount: 800, amountPaid: 0, amountDue: 800, therapists: [], therapist: null, payments: [], isLocked: false };
const show = (props = {}) => render(<MemoryRouter><BookingActionModal isOpen booking={booking} therapists={[]} rooms={[]} services={[{ id: 's1', name: 'Mat Pilates', duration_minutes: 60, price_npr: 800 }]} userRole="manager" initialTab="details" variant="panel"
  onClose={() => {}} onUpdateStatus={vi.fn()} onAssignTherapist={vi.fn()} onEditBooking={vi.fn()} onAddServiceStart={vi.fn()} onRebookStart={vi.fn()} onRescheduleStart={vi.fn()} onRefreshBooking={vi.fn()} onRecordPayment={vi.fn()} {...props} /></MemoryRouter>);
const spotInfo = { data: { session_id: 'c1', branch_id: 'b1', name: 'Mat Pilates 7am', date: '2026-11-22', start_time: '07:00:00', end_time: '08:00:00' }, error: null };
const names = () => [...document.querySelectorAll('button')].map((b) => b.textContent.trim());

describe('booking panel on a class spot', () => {
  it.each(['panel', 'modal'])('%s: names the class, links to it and keeps only the money', async (variant) => {
    t.spot.mockResolvedValue(spotInfo);
    show({ variant });
    await screen.findByText('Mat Pilates 7am');
    await waitFor(() => expect(document.querySelector('[data-booking-block]')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Open class' })).toBeTruthy();
    for (const word of [/^Start$/, /^Complete/, /No.show/i, /^Cancel/, /^Reschedule$/, /^Rebook$/, /Service$/, /^Extend/, /^Remove/, /Instructors/, /^Assigned/]) expect(names().some((n) => word.test(n)), String(word)).toBe(false);
    expect(screen.queryByRole('button', { name: 'More actions' })?.disabled ?? true).toBe(true);
    expect(names().some((n) => /Payment/.test(n))).toBe(true);
  });
  it('an ordinary booking of a fitness studio keeps its actions', async () => {
    t.spot.mockResolvedValue({ data: null, error: null });
    show();
    await waitFor(() => expect(names().some((n) => /^Start/.test(n))).toBe(true));
    expect(screen.queryByRole('button', { name: 'Open class' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    expect(screen.getByText('Cancel booking')).toBeTruthy();
  });
  it('other businesses never ask', async () => {
    t.industryType = 'spa';
    show();
    await waitFor(() => expect(names().some((n) => /^Start/.test(n))).toBe(true));
    expect(t.spot).not.toHaveBeenCalled();
  });
});
