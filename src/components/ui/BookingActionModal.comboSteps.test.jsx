// @vitest-environment jsdom
// ZNLY-791: the Assign tab of a COMBO booking: one row per step, one Save that sends each changed step through assignComboLine.
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, act } from '@testing-library/react';

vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { role: 'manager', id: 'u1' }, user: { id: 'u1' } }), useOptionalAuth: () => ({ profile: { role: 'manager', id: 'u1' }, user: { id: 'u1' } }) }));
vi.mock('../../contexts/BranchContext', () => ({ useBranch: () => ({ activeBranch: { id: 'b1', name: 'Lazimpat' }, branchId: 'b1' }) }));
vi.mock('../../contexts/OrgContext', () => ({ useOrg: () => ({ org: { id: 'o1', slug: 'sami' }, paymentMethods: ['Cash'], orgSettings: {}, staffLabel: 'Therapist', staffLabelPlural: 'Therapists', multiServiceBookings: false }) }));
// The guard runs the write once, with an override reason the way a confirmed prompt would hand one back.
vi.mock('../../contexts/AvailabilityOverrideContext', () => ({ useAvailabilityGuard: () => ({ guard: async (run) => run('because'), canOverride: true }) }));
vi.mock('../../hooks/useBlockOverlap', () => ({ useBlockOverlap: () => ({ message: null }), useDayBlocks: () => [] }));
vi.mock('../../hooks/useDayAvailability', () => ({ useDayAvailability: () => ({ ready: false, bookings: [], offById: {} }) }));
// steps.byId[bookingId] = the steps, or 'pending' (a read that has not answered yet; steps.release[bookingId]() answers it)
const steps = vi.hoisted(() => ({ byId: {}, release: {} }));
const save = vi.hoisted(() => ({ calls: [], results: {} }));
vi.mock('../../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  getBookingPanel: vi.fn(async ({ booking }) => ({ data: { block: [rowOf(booking)], related: [], siblings: [], due: { bookings: [] }, creator: null, referral: null, productSales: [], isFirstBooking: false, membership: null, memberCtx: {}, hasInvoice: false }, error: null })),
  fetchMemberDiscountContext: vi.fn(async () => ({ data: null })),
  fetchDiscountApprovers: vi.fn(async () => ({ data: [] })),
  fetchComboSteps: vi.fn((id) => {
    const r = steps.byId[id];
    if (r === 'pending') return new Promise((res) => { steps.release[id] = () => res({ data: steps.late[id], error: null }); });
    return Promise.resolve({ data: r || [], error: null });
  }),
  assignComboLine: vi.fn(async (args) => { save.calls.push(args); return save.results[args.itemId] || { data: {}, error: null }; }),
}));
steps.late = {};
import { MemoryRouter } from 'react-router-dom';
import BookingActionModal from './BookingActionModal';

beforeAll(() => {
  window.ResizeObserver = window.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  globalThis.ResizeObserver = window.ResizeObserver;
  window.matchMedia = window.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  window.HTMLElement.prototype.scrollIntoView = window.HTMLElement.prototype.scrollIntoView || (() => {});
});
beforeEach(() => { steps.byId = {}; steps.release = {}; steps.late = {}; save.calls = []; save.results = {}; });
afterEach(cleanup);

function rowOf(b) {
  return { id: b.bookingId, booking_number: b.id, visit_id: 'v', status: b.status === 'in-progress' ? 'In-Progress' : 'Confirmed', payment_status: 'unpaid', date: '2026-12-17', start_time: '11:00:00', end_time: '12:00:00', base_amount: 100, discount_amount: 0, final_amount: 100, service_id: 's', therapist_id: null, service: { name: 'Combo', duration_minutes: 60 }, booking_therapists: [], payments: [], payment_refunds: [] };
}
const view = (id, status = 'confirmed') => ({
  id: `BK-${id}`, bookingId: id, visitId: 'v', customerName: 'Sita', customerPhone: '+9779800000000', service: 'Combo', serviceId: 's', duration: '60 min', serviceMinutes: 60,
  date: '2026-12-17', time: '11:00', startTime: '11:00:00', endTime: '12:00:00', status, paymentStatus: 'unpaid', baseAmount: 100, discountAmount: 0, finalAmount: 100,
  amountPaid: 0, amountDue: 100, therapists: [], therapist: null, payments: [], isLocked: false,
});
const step = (id, name, start, staff) => ({
  id, service_id: `sv-${id}`, therapist_id: staff, room_id: null, start_time: start, end_time: null,
  service: { name, duration_minutes: 30, requires_therapist: true }, room: null, therapist: staff ? { id: staff, name: 'Tara' } : null,
});
const ui = (booking) => <MemoryRouter><BookingActionModal isOpen={!!booking} booking={booking} therapists={[{ id: 't1', name: 'Tara' }, { id: 't2', name: 'Sami' }]} rooms={[]} services={[]} userRole="manager" onClose={() => {}} initialTab="assign" variant="panel" onRefreshBooking={vi.fn()} onRecordPayment={vi.fn()} onGroupPaymentRecorded={vi.fn()} /></MemoryRouter>;
const saveBtn = () => screen.getAllByText(/Save assignment/i)[0].closest('button');
const setHour = (stepId, v) => {
  const hour = document.querySelector(`[data-combo-step="${stepId}"] input[type="text"]`);
  fireEvent.change(hour, { target: { value: v } }); fireEvent.blur(hour);
};

describe('combo Assign tab in the booking panel (ZNLY-791)', () => {
  it('a modal with no booking open does not throw', () => {
    expect(() => render(ui(null))).not.toThrow();
  });

  it('a combo shows one row per step; a normal booking keeps the old rows', async () => {
    steps.byId.c1 = [step('a', 'Face', '11:00:00', 't1'), step('b', 'Foot', '11:30:00', null)];
    const { unmount } = render(ui(view('c1')));
    await waitFor(() => expect(document.querySelectorAll('[data-combo-step]').length).toBe(2));
    expect(document.querySelector('[data-staff-rows]')).toBeNull();
    unmount();
    render(ui(view('n1')));
    await waitFor(() => expect(document.querySelector('[data-staff-rows]')).toBeTruthy());
    expect(document.querySelector('[data-combo-step]')).toBeNull();
  });

  it('a booking opened while the previous read is still in flight never shows the previous steps', async () => {
    steps.byId.c1 = 'pending';
    steps.late.c1 = [step('a', 'Face', '11:00:00', 't1')];
    steps.byId.c2 = [step('x', 'Hot stone', '12:00:00', 't1')];
    const { rerender } = render(ui(view('c1')));
    rerender(ui(view('c2')));
    await waitFor(() => expect(screen.getByText('Hot stone')).toBeTruthy());
    await act(async () => { steps.release.c1(); await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByText('Face')).toBeNull();
    expect(screen.getByText('Hot stone')).toBeTruthy();
  });

  it('Save sends only the changed step, through the override guard, then clears the edit', async () => {
    steps.byId.c1 = [step('a', 'Face', '11:00:00', 't1'), step('b', 'Foot', '11:30:00', null)];
    render(ui(view('c1')));
    await waitFor(() => expect(document.querySelectorAll('[data-combo-step]').length).toBe(2));
    expect(saveBtn().disabled).toBe(true);
    setHour('b', '9');
    await waitFor(() => expect(saveBtn().disabled).toBe(false));
    fireEvent.click(saveBtn());
    await waitFor(() => expect(save.calls.length).toBe(1));
    expect(save.calls[0]).toEqual({ itemId: 'b', therapistId: undefined, roomId: undefined, startTime: '09:30', overrideReason: 'because' });
    await waitFor(() => expect(saveBtn().disabled).toBe(true));
  });

  it('a refusal names the failing step, keeps the earlier saves, and shows the real message', async () => {
    steps.byId.c1 = [step('a', 'Face', '11:00:00', 't1'), step('b', 'Foot', '11:30:00', 't1')];
    save.results.b = { data: null, error: { code: 'BOOKING_PAID', message: 'This booking is already paid.' } };
    render(ui(view('c1')));
    await waitFor(() => expect(document.querySelectorAll('[data-combo-step]').length).toBe(2));
    setHour('a', '9'); setHour('b', '10');
    await waitFor(() => expect(saveBtn().disabled).toBe(false));
    fireEvent.click(saveBtn());
    await screen.findByText(/Not saved for Foot/);
    expect(document.body.textContent).toMatch(/already paid/i);
    expect(save.calls.map((c) => c.itemId)).toEqual(['a', 'b']);
  });

  it('an In-Progress combo shows Save, and blocks a changed step that needs someone but has no one', async () => {
    steps.byId.c1 = [step('a', 'Face', '11:00:00', 't1'), step('b', 'Foot', '11:30:00', null)];
    render(ui(view('c1', 'in-progress')));
    await waitFor(() => expect(document.querySelectorAll('[data-combo-step]').length).toBe(2));
    expect(saveBtn()).toBeTruthy();
    setHour('b', '9');
    await waitFor(() => expect(document.querySelector('[data-steps-missing]')).toBeTruthy());
    expect(document.querySelector('[data-steps-missing]').textContent).toMatch(/Foot/);
    expect(saveBtn().disabled).toBe(true);
    setHour('a', '10'); // a changed step WITH someone is fine, but b is still missing
    expect(saveBtn().disabled).toBe(true);
  });

  it('a pending combo may save a step that is still unassigned', async () => {
    steps.byId.c1 = [step('b', 'Foot', '11:30:00', null)];
    render(ui(view('c1')));
    await waitFor(() => expect(document.querySelectorAll('[data-combo-step]').length).toBe(1));
    setHour('b', '9');
    await waitFor(() => expect(saveBtn().disabled).toBe(false));
  });

  it('a step with no start is pre-filled with the booking start so Save can send one', async () => {
    steps.byId.c1 = [step('b', 'Foot', null, 't1')];
    render(ui(view('c1')));
    await waitFor(() => expect(saveBtn().disabled).toBe(false));
    fireEvent.click(saveBtn());
    await waitFor(() => expect(save.calls[0]?.startTime).toBe('11:00'));
  });
});
