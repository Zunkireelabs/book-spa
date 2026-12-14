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

const raw = (id, number, name, price, visit = 'v1', start = '16:00:00', paid = 0) => ({ id, booking_number: number, visit_id: visit, status: 'Confirmed', payment_status: paid ? 'paid' : 'unpaid', date: '2026-12-11', start_time: start, end_time: start.replace(':00:', ':15:'), base_amount: price, discount_amount: 0, final_amount: price, service_id: id, therapist_id: 't1', service: { name, duration_minutes: 15 }, therapist: { name: 'Nilisha S.' }, booking_therapists: [], payments: paid ? [{ amount: paid }] : [], payment_refunds: [] });
const lip = raw('lip', 'BK-20261211-0020', 'Upper Lip', 99, 'v1', '16:30:00');
const brows = raw('brows', 'BK-20261211-0019', 'Brows Shaping', 349, 'v1', '16:00:00');
const lash = raw('lash', 'BK-20261211-0031', 'Lash Tint', 799, 'v2', '18:00:00'); // a separate booking the same day
const booking = {
  id: 'BK-20261211-0020', bookingId: 'lip', visitId: 'v1', customerName: 'Rojina Ghimire', customerPhone: '+9779800000000', service: 'Upper Lip', serviceId: 'lip', duration: '15 min', serviceMinutes: 15,
  date: '2026-12-11', time: '16:30', startTime: '16:30:00', endTime: '16:45:00', status: 'confirmed', paymentStatus: 'unpaid', baseAmount: 99, discountAmount: 0, finalAmount: 99,
  amountPaid: 0, amountDue: 99, therapists: [{ id: 't1', name: 'Nilisha S.' }], therapist: { id: 't1', name: 'Nilisha S.' }, payments: [], isLocked: false,
};
const npr = (n) => `NPR ${n.toLocaleString('en-IN')}`;
const open = async ({ block, related, siblings = related, tab = 'details', b = booking }) => {
  panel.data = { block, related, siblings, due: { bookings: [] }, creator: null, referral: null, productSales: [], isFirstBooking: false, membership: null, memberCtx: {}, hasInvoice: false };
  render(<MemoryRouter><BookingActionModal isOpen booking={b} therapists={[{ id: 't1', name: 'Nilisha S.' }]} rooms={[]} services={[]} userRole="manager" onClose={() => {}} initialTab={tab} variant="panel" onRefreshBooking={vi.fn()} onRecordPayment={vi.fn()} onGroupPaymentRecorded={vi.fn()} /></MemoryRouter>);
  await waitFor(() => expect(document.body.textContent).toMatch(/Brows Shaping/));
};
const text = () => document.body.textContent.replace(/\s+/g, ' ');
const checkout = async () => {
  const btn = () => [...document.querySelectorAll('button')].find((x) => /^Checkout/.test(x.textContent.trim()) && !x.disabled);
  await waitFor(() => expect(btn()).toBeTruthy());
  fireEvent.click(btn());
  await screen.findByTestId('checkout');
  const p = seen.props;
  return { total: [p.booking, ...p.additionalBookings].reduce((s, r) => s + Number(r.final_amount), 0), ticked: p.additionalBookings.map((r) => r.bookingId) };
};

describe('booking panel, OFF org: Today\'s services lists only other bookings (ZNLY-668 part 2)', () => {
  it('(a) a same-visit sibling: no section, every total 448', async () => {
    await open({ block: [lip, brows], related: [brows] });
    expect(text()).not.toMatch(/(Today's|Other Day) Services/i);
    expect(text()).toMatch(/Total ?NPR 448/);
    cleanup();
    await open({ block: [lip, brows], related: [brows], tab: 'payment' });
    expect(text()).not.toMatch(/(Today's|Other Day) Services/i);
    expect(text()).not.toMatch(/Grand Total/); // the invoice total above IS the total: no second, repeated total
    expect(document.querySelector('[data-invoice-total]').textContent).toBe(npr(448));
    cleanup();
    await open({ block: [lip, brows], related: [brows], tab: 'discount' });
    await waitFor(() => expect(text()).toMatch(/Overall Total ?NPR 448/));
    expect(screen.getAllByText('BK-20261211-0019').length).toBe(1); // the sibling is still discountable, once (the discount form's row; the panel's own service list sits above it)
    cleanup();
    await open({ block: [lip, brows], related: [brows] });
    expect(await checkout()).toEqual({ total: 448, ticked: ['brows'] });
  });

  it('(b) plus a separate same-day booking: listed once, totals 448 + 799', async () => {
    await open({ block: [lip, brows], related: [brows, lash] });
    expect(text()).toMatch(/(Today's|Other Day) Services \(1\)/i);
    expect(screen.getAllByText(/#BK-20261211-0031/).length).toBe(1);
    expect(text()).not.toMatch(/#BK-20261211-0019/);
    cleanup();
    await open({ block: [lip, brows], related: [brows, lash], tab: 'payment' });
    expect(text()).toMatch(new RegExp(`Grand Total \\(3 services\\) ?${npr(1247)}`));
    cleanup();
    await open({ block: [lip, brows], related: [brows, lash], tab: 'discount' });
    await waitFor(() => expect(text()).toMatch(new RegExp(`Overall Total ?${npr(1247)}`)));
    cleanup();
    await open({ block: [lip, brows], related: [brows, lash] });
    expect(await checkout()).toEqual({ total: 1247, ticked: ['brows', 'lash'] });
  });

  it('a paid service of this booking is not listed again under "Already paid"', async () => {
    const paidBrows = raw('brows', 'BK-20261211-0019', 'Brows Shaping', 349, 'v1', '16:00:00', 349);
    const paidLash = raw('lash', 'BK-20261211-0031', 'Lash Tint', 799, 'v2', '18:00:00', 799);
    await open({ block: [lip, paidBrows], related: [], siblings: [paidBrows] });
    expect(text()).not.toMatch(/Already paid for this customer today/);
    cleanup();
    await open({ block: [lip, paidBrows], related: [], siblings: [paidBrows, paidLash] });
    expect(text()).toMatch(/Already paid for this customer today/);
    expect(text()).toMatch(/#BK-20261211-0031/);
    expect(text()).not.toMatch(/#BK-20261211-0019/);
  });
});

describe('booking panel, ON org: unchanged (ZNLY-668 part 2)', () => {
  it('(c) same visit: no section, payment 448, checkout 448', async () => {
    org.multi = true;
    await open({ block: [lip, brows], related: [brows], tab: 'payment' });
    expect(text()).not.toMatch(/(Today's|Other Day) Services/i);
    expect(document.querySelector('[data-invoice-total]').textContent).toBe(npr(448));
    cleanup();
    await open({ block: [lip, brows], related: [brows] });
    expect(await checkout()).toEqual({ total: 448, ticked: ['brows'] });
  });
});
