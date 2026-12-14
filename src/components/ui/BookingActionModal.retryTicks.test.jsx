// @vitest-environment jsdom
// ZNLY-668 part 5: the REAL checkout inside the real panel.
// (setup copied from BookingActionModal.staleLists.test.jsx)
// 1. after a refusal for out-of-date data, the panel re-reads by itself: the open checkout then lists only live services, with the right total;
// 2. a switch to another booking (read pending or failed) never shows the previous booking's services in Discount, Payment or checkout.
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, act } from '@testing-library/react';

const org = vi.hoisted(() => ({ multi: false }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { role: 'manager', id: 'u1' }, user: { id: 'u1' } }), useOptionalAuth: () => ({ profile: { role: 'manager', id: 'u1' }, user: { id: 'u1' } }) }));
vi.mock('../../contexts/BranchContext', () => ({ useBranch: () => ({ activeBranch: { id: 'b1', name: 'Lazimpat' }, branchId: 'b1' }) }));
vi.mock('../../contexts/OrgContext', () => ({ useOrg: () => ({ org: { id: 'o1', slug: 'sami' }, paymentMethods: ['Cash'], orgSettings: {}, staffLabel: 'Therapist', staffLabelPlural: 'Therapists', multiServiceBookings: org.multi }) }));
vi.mock('../../hooks/useBlockOverlap', () => ({ useBlockOverlap: () => ({ message: null }), useDayBlocks: () => [] }));
vi.mock('../../hooks/useDayAvailability', () => ({ useDayAvailability: () => ({ ready: false, bookings: [], offById: {} }) }));
// panel.reads[bookingId] = the panel read's answer for that booking: data, 'fail', or 'pending'
const panel = vi.hoisted(() => ({ reads: {} }));
vi.mock('../../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  getBookingPanel: vi.fn(async ({ booking }) => {
    const r = panel.reads[booking.bookingId];
    if (r === 'pending') return new Promise(() => {});
    if (typeof r === 'function') return r();
    if (r === 'fail') return { data: null, error: { message: 'Failed to fetch' } };
    return { data: r, error: null };
  }),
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
afterEach(() => { cleanup(); org.multi = false; panel.reads = {}; });

const raw = (id, number, name, price, visit, start, status = 'Confirmed') => ({ id, booking_number: number, visit_id: visit, status, payment_status: 'unpaid', date: '2026-12-11', start_time: start, end_time: start.replace(':00:', ':15:'), base_amount: price, discount_amount: 0, final_amount: price, service_id: id, therapist_id: 't1', service: { name, duration_minutes: 15 }, therapist: { name: 'Nilisha S.' }, booking_therapists: [], payments: [], payment_refunds: [] });
const read = (block, related) => ({ block, related, siblings: related, due: { bookings: [] }, creator: null, referral: null, productSales: [], isFirstBooking: false, membership: null, memberCtx: {}, hasInvoice: false });
const lip = raw('lip', 'BK-20261211-0020', 'Upper Lip', 99, 'v1', '16:30:00');
const brows = raw('brows', 'BK-20261211-0019', 'Brows Shaping', 349, 'v1', '16:00:00');
const lash = raw('lash', 'BK-20261211-0031', 'Lash Tint', 799, 'v2', '18:00:00');
const nail = raw('nail', 'BK-20261211-0040', 'Gel Polish', 600, 'v9', '12:00:00');
const view = (row, extra = {}) => ({
  id: row.booking_number, bookingId: row.id, visitId: row.visit_id, customerName: 'Rojina Ghimire', customerPhone: '+9779800000000', service: row.service.name, serviceId: row.id, duration: '15 min', serviceMinutes: 15,
  date: '2026-12-11', time: row.start_time.slice(0, 5), startTime: row.start_time, endTime: row.end_time, status: 'confirmed', paymentStatus: 'unpaid', baseAmount: row.base_amount, discountAmount: 0, finalAmount: row.final_amount,
  amountPaid: 0, amountDue: row.final_amount, therapists: [{ id: 't1', name: 'Nilisha S.' }], therapist: { id: 't1', name: 'Nilisha S.' }, payments: [], isLocked: false, ...extra,
});
const ui = (booking, tab) => <MemoryRouter><BookingActionModal isOpen booking={booking} therapists={[{ id: 't1', name: 'Nilisha S.' }]} rooms={[]} services={[]} userRole="manager" onClose={() => {}} initialTab={tab} variant="panel" instantRows={[lip]} onRefreshBooking={vi.fn()} onRecordPayment={vi.fn()} onGroupPaymentRecorded={vi.fn()} /></MemoryRouter>;
const collectBtn = () => [...document.querySelectorAll('button')].find((b) => /^Collect NPR/.test(b.textContent.trim()));
const openCheckout = async () => {
  const btn = () => [...document.querySelectorAll('button')].find((x) => /^Checkout/.test(x.textContent.trim()) && !x.disabled);
  await waitFor(() => expect(btn()).toBeTruthy());
  fireEvent.click(btn());
  await waitFor(() => expect(collectBtn()).toBeTruthy());
};

const due = (amount) => ({ bookingId: 'old', id: 'BK-OLD', bookingNumber: 'BK-OLD', booking_number: 'BK-OLD', amountDue: amount, final_amount: amount, finalAmount: amount, amountPaid: 0 });
describe('the earlier balance is ticked in the real checkout (ZNLY-668 part 5)', () => {
  it('a normal first open: ticked, Collect 139', async () => {
    panel.reads.lip = { ...read([lip], []), due: { bookings: [due(40)] } };
    render(ui(view(lip, { finalAmount: 99, baseAmount: 99 }), 'details'));
    await openCheckout();
    await waitFor(() => expect(collectBtn().textContent).toMatch(/139/));
  });
  it('first read failed, Retry works: the same ticked row, Collect 139', async () => {
    panel.reads.lip = 'fail';
    const { rerender } = render(ui(view(lip, { finalAmount: 99, baseAmount: 99 }), 'details'));
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    await openCheckout();
    panel.reads.lip = { ...read([lip], []), due: { bookings: [due(40)] } };
    const retry = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Retry');
    await act(async () => { fireEvent.click(retry); });
    await waitFor(() => expect(document.body.textContent).toMatch(/BK-OLD/));
    await waitFor(() => expect(collectBtn().textContent).toMatch(/139/));
  });
});

describe('Collect is off while the panel re-reads (ZNLY-668 part 6)', () => {
  it('the booking changes 100 -> 150: Collect is off at once and while the read is pending, then offers 150', async () => {
    const row = (n) => ({ ...lip, base_amount: n, final_amount: n });
    panel.reads.lip = read([row(100)], []);
    const view100 = view(lip, { finalAmount: 100, baseAmount: 100 });
    const { rerender } = render(ui(view100, 'details'));
    await openCheckout();
    await waitFor(() => expect(collectBtn().textContent).toMatch(/100/));
    let land; panel.reads.lip = () => new Promise((res) => { land = () => res({ data: read([row(150)], []), error: null }); });
    rerender(ui(view(lip, { finalAmount: 150, baseAmount: 150 }), 'details')); // the parent refresh
    expect(collectBtn().disabled).toBe(true); // the same render: no gap with the old 100
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(collectBtn().disabled).toBe(true); // read still pending
    await act(async () => { land(); });
    await waitFor(() => expect(collectBtn().disabled).toBe(false));
    expect(collectBtn().textContent).toMatch(/150/);
  });
});
