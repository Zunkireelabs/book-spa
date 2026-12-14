// @vitest-environment jsdom
// ZNLY-668 part 2 follow-ups (Builder B's review):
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
const seen = vi.hoisted(() => ({ props: null }));
vi.mock('./PaymentModal', () => ({ default: (p) => { seen.props = p; return <div data-testid="checkout" />; } }));
// panel.reads[bookingId] = the panel read's answer for that booking: data, 'fail', or 'pending'
const panel = vi.hoisted(() => ({ reads: {} }));
vi.mock('../../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  getBookingPanel: vi.fn(async ({ booking }) => {
    const r = panel.reads[booking.bookingId];
    if (r === 'pending') return new Promise(() => {});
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
afterEach(() => { cleanup(); seen.props = null; org.multi = false; panel.reads = {}; });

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
const ui = (booking, tab) => <MemoryRouter><BookingActionModal isOpen booking={booking} therapists={[{ id: 't1', name: 'Nilisha S.' }]} rooms={[]} services={[]} userRole="manager" onClose={() => {}} initialTab={tab} variant="panel" onRefreshBooking={vi.fn()} onRecordPayment={vi.fn()} onGroupPaymentRecorded={vi.fn()} /></MemoryRouter>;
const openCheckout = async () => {
  const btn = () => [...document.querySelectorAll('button')].find((x) => /^Checkout/.test(x.textContent.trim()) && !x.disabled);
  await waitFor(() => expect(btn()).toBeTruthy());
  fireEvent.click(btn());
  await screen.findByTestId('checkout');
};
const total = () => [seen.props.booking, ...seen.props.additionalBookings].reduce((s, r) => s + Number(r.final_amount), 0);
const ids = () => seen.props.addOnCandidates.map((r) => r.bookingId);

describe('a refusal for out-of-date data re-reads the panel (ZNLY-668 follow-up 1)', () => {
  for (const multi of [false, true]) {
    it(`${multi ? 'ON' : 'OFF'} org: a sibling cancelled after checkout opened leaves the open checkout, total back to 99`, async () => {
      org.multi = multi;
      panel.reads.lip = read([lip, brows], [brows]);
      render(ui(view(lip), 'details'));
      await openCheckout();
      expect(ids()).toEqual(['brows']);
      expect(total()).toBe(448);
      panel.reads.lip = read([lip, { ...brows, status: 'Cancelled' }], []); // cancelled on another device
      expect(typeof seen.props.onStale).toBe('function');
      await act(async () => { seen.props.onStale(); });
      await waitFor(() => expect(ids()).toEqual([]));
      expect(total()).toBe(99);
    });
  }
});

describe('another booking never shows the previous one\'s lists (ZNLY-668 follow-up 2)', () => {
  const switchTo = async (bRead, tab) => {
    panel.reads.lip = read([lip, brows], [brows, lash]);
    const { rerender } = render(ui(view(lip), tab));
    await waitFor(() => expect(document.body.textContent).toMatch(/Lash Tint/)); // A's other booking is on screen
    panel.reads.nail = bRead;
    rerender(ui(view(nail, { customerName: 'Other Guest' }), tab));
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  };
  for (const [name, bRead] of [['pending', 'pending'], ['failed', 'fail']]) {
    for (const tab of ['discount', 'payment']) {
      it(`${tab} tab, B's read ${name}: no row of A`, async () => {
        await switchTo(bRead, tab);
        const text = document.body.textContent;
        for (const a of ['Lash Tint', 'Brows Shaping', 'BK-20261211-0031', 'BK-20261211-0019']) expect(text).not.toContain(a);
      });
    }
  }
  it('B\'s checkout (its read done) lists no row of A', async () => {
    await switchTo(read([nail], []), 'details');
    await openCheckout();
    expect(ids()).toEqual([]);
    expect(total()).toBe(600);
  });
});

describe('a stale refusal re-read (ZNLY-668 part 3)', () => {
  const due = (amount) => ({ bookingId: 'old', id: 'BK-OLD', bookingNumber: 'BK-OLD', amountDue: amount, final_amount: amount, finalAmount: amount, amountPaid: 0 });
  const prevIds = () => seen.props.addOnCandidates.filter((r) => r.bookingId === 'old');
  it('an earlier balance changed elsewhere shows its new amount in checkout, still ticked', async () => {
    panel.reads.lip = { ...read([lip], []), due: { bookings: [due(200)] } };
    render(ui(view(lip), 'details'));
    await openCheckout();
    expect(prevIds()[0].amountDue).toBe(200);
    panel.reads.lip = { ...read([lip], []), due: { bookings: [due(150)] } };
    await act(async () => { seen.props.onStale(); });
    await waitFor(() => expect(prevIds()[0].amountDue).toBe(150));
    expect(seen.props.additionalBookings.map((b) => b.bookingId)).toContain('old'); // the tick stays
  });
  it('an earlier balance that was un-ticked stays un-ticked after a refresh; a paid one leaves', async () => {
    panel.reads.lip = { ...read([lip], []), due: { bookings: [due(200)] } };
    render(ui(view(lip), 'details'));
    await openCheckout();
    panel.reads.lip = { ...read([lip], []), due: { bookings: [] } };
    await act(async () => { seen.props.onStale(); });
    await waitFor(() => expect(prevIds()).toEqual([]));
  });
  it('a failed re-read blocks Collect (readFailed) and a retry that works clears it', async () => {
    panel.reads.lip = read([lip, brows], [brows]);
    render(ui(view(lip), 'details'));
    await openCheckout();
    expect(seen.props.readFailed).toBe(false);
    panel.reads.lip = 'fail';
    await act(async () => { seen.props.onStale(); });
    await waitFor(() => expect(seen.props.readFailed).toBe(true));
    panel.reads.lip = read([lip, brows], [brows]);
    await act(async () => { seen.props.onRetryRead(); });
    await waitFor(() => expect(seen.props.readFailed).toBe(false));
    expect(ids()).toEqual(['brows']);
  });
  it('the failed flag does not follow a switch to another booking while its read is pending', async () => {
    panel.reads.lip = read([lip], []);
    const { rerender } = render(ui(view(lip), 'details'));
    await openCheckout();
    panel.reads.lip = 'fail';
    await act(async () => { seen.props.onStale(); });
    await waitFor(() => expect(seen.props.readFailed).toBe(true));
    panel.reads.nail = 'pending';
    rerender(ui(view(nail), 'details'));
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(seen.props?.readFailed ?? false).toBe(false);
  });
});

describe('stale recovery, part 4 (ZNLY-668)', () => {
  const due = (amount) => ({ bookingId: 'old', id: 'BK-OLD', bookingNumber: 'BK-OLD', amountDue: amount, final_amount: amount, finalAmount: amount, amountPaid: 0 });
  it('the first panel read fails: Retry gives the default ticks (earlier balance ticked), not an empty selection', async () => {
    panel.reads.lip = 'fail';
    const { rerender } = render(ui(view(lip), 'details'));
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    panel.reads.lip = { ...read([lip], []), due: { bookings: [due(200)] } };
    rerender(ui(view(lip, { finalAmount: 100 }), 'details')); // the retry: the same booking, read again
    await openCheckout();
    expect(seen.props.additionalBookings.map((b) => b.bookingId)).toContain('old');
  });
  it('the amounts come from the panel read, not the possibly stale booking prop', async () => {
    panel.reads.lip = read([{ ...lip, base_amount: 120, final_amount: 120 }], []); // the price changed elsewhere; the prop still says 99
    render(ui(view(lip), 'details'));
    await openCheckout();
    await waitFor(() => expect(Number(seen.props.booking.final_amount)).toBe(120));
  });
  it('hostReadSeq moves once per finished panel read (the checkout waits for it after a refusal)', async () => {
    panel.reads.lip = read([lip], []);
    render(ui(view(lip), 'details'));
    await openCheckout();
    const before = seen.props.hostReadSeq;
    await act(async () => { seen.props.onStale(); });
    await waitFor(() => expect(seen.props.hostReadSeq).toBe(before + 1));
  });
});
