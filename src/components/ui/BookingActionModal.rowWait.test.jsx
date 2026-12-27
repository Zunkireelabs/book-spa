// @vitest-environment jsdom
// Pressing one service's button leaves the other services' buttons on; a second press is saved after the first, never at the same time.
import React from 'react';
import { it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, act } from '@testing-library/react';

vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { role: 'manager', id: 'u1' }, user: { id: 'u1' } }), useOptionalAuth: () => ({ profile: { role: 'manager', id: 'u1' }, user: { id: 'u1' } }) }));
vi.mock('../../contexts/BranchContext', () => ({ useBranch: () => ({ activeBranch: { id: 'b1', name: 'Lazimpat' }, branchId: 'b1' }) }));
vi.mock('../../contexts/OrgContext', () => ({ useOrg: () => ({ org: { id: 'o1', slug: 'sami' }, paymentMethods: ['Cash'], orgSettings: {}, staffLabel: 'Therapist', staffLabelPlural: 'Therapists', multiServiceBookings: true }) }));
vi.mock('../../hooks/useBlockOverlap', () => ({ useBlockOverlap: () => ({ message: null }), useDayBlocks: () => [] }));
vi.mock('../../hooks/useDayAvailability', () => ({ useDayAvailability: () => ({ ready: false, bookings: [], offById: {} }) }));
const db = vi.hoisted(() => ({ rows: [] }));
vi.mock('../../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  getBookingPanel: vi.fn(async () => ({ data: { block: db.rows.map((r) => ({ ...r })), related: [], siblings: [], due: { bookings: [] }, creator: null, referral: null, productSales: [], isFirstBooking: false, membership: null, memberCtx: {}, hasInvoice: false }, error: null })),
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

const raw = (id, name, start) => ({ id, booking_number: id, visit_id: 'v1', status: 'Pending', payment_status: 'unpaid', date: '2026-12-11', start_time: `${start}:00:00`, end_time: `${start}:15:00`, base_amount: 100, discount_amount: 0, final_amount: 100, service_id: id, therapist_id: 't1', service: { name, duration_minutes: 15 }, therapist: { name: 'Nilisha S.' }, booking_therapists: [], payments: [], payment_refunds: [] });

it('only the pressed service waits, and two presses are saved one after the other', async () => {
  db.rows = [raw('a', 'Brows', '16'), raw('b', 'Lash', '17'), raw('c', 'Tint', '18')];
  const calls = [];
  const onUpdateStatus = vi.fn((id) => new Promise((done) => calls.push({ id, done: () => { db.rows.find((r) => r.id === id).status = 'Confirmed'; done({ data: {} }); } })));
  const booking = { id: 'a', bookingId: 'a', visitId: 'v1', customerName: 'Rojina', service: 'Brows', serviceId: 'a', duration: '15 min', serviceMinutes: 15, date: '2026-12-11', time: '16:00', startTime: '16:00:00', endTime: '16:15:00', status: 'pending', paymentStatus: 'unpaid', baseAmount: 100, discountAmount: 0, finalAmount: 100, amountPaid: 0, amountDue: 100, therapists: [{ id: 't1', name: 'Nilisha S.' }], therapist: { id: 't1', name: 'Nilisha S.' }, payments: [], isLocked: false };
  render(<MemoryRouter><BookingActionModal isOpen variant="panel" booking={booking} therapists={[{ id: 't1', name: 'Nilisha S.' }]} rooms={[]} services={[]} branchId="b1" userRole="manager" onClose={() => {}} onUpdateStatus={onUpdateStatus} onRefreshBooking={vi.fn()} /></MemoryRouter>);
  const btn = (n) => screen.queryByRole('button', { name: `Confirm ${n}` });
  await waitFor(() => expect(btn('Lash')?.disabled).toBe(false));

  fireEvent.click(btn('Lash'));
  await waitFor(() => expect(calls.map((c) => c.id)).toEqual(['b']));
  expect(btn('Lash').disabled).toBe(true);
  expect(btn('Tint').disabled).toBe(false);
  expect(btn('Brows').disabled).toBe(false);

  fireEvent.click(btn('Tint'));
  await waitFor(() => expect(btn('Tint').disabled).toBe(true));
  expect(calls).toHaveLength(1); // queued, not sent alongside
  await act(async () => calls[0].done());
  await waitFor(() => expect(calls.map((c) => c.id)).toEqual(['b', 'c']));
  await act(async () => calls[1].done());
  await waitFor(() => { ['Lash', 'Tint'].forEach((n) => expect(screen.getByRole('button', { name: `Start ${n}` }).disabled).toBe(false)); });
  expect(btn('Brows').disabled).toBe(false);
});
