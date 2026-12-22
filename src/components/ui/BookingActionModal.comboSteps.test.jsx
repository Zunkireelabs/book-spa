// @vitest-environment jsdom
// ZNLY-791: the Assign tab of a COMBO booking: one row per step, one Save that sends each changed step through assignComboLine.
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent, act } from '@testing-library/react';

// ZNLY-566: TimeBoxInput is now the BoardUI segmented time field. These tests are about the Assign tab's save rules, not the widget,
// so it stands in two plain text boxes (hour, minute) with the same 'HH:MM' value / onChange contract.
vi.mock('./TimeBoxInput', () => ({
  default: ({ value, onChange }) => {
    const [h = '', m = ''] = String(value || '').split(':');
    const pad = (x) => String(x).padStart(2, '0');
    return (<><input type="text" value={h} onChange={(e) => onChange(`${pad(e.target.value)}:${m || '00'}`)} /><input type="text" value={m} onChange={(e) => onChange(`${h || '00'}:${pad(e.target.value)}`)} /></>);
  },
}));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ profile: { role: 'manager', id: 'u1' }, user: { id: 'u1' } }), useOptionalAuth: () => ({ profile: { role: 'manager', id: 'u1' }, user: { id: 'u1' } }) }));
vi.mock('../../contexts/BranchContext', () => ({ useBranch: () => ({ activeBranch: { id: 'b1', name: 'Lazimpat' }, branchId: 'b1' }) }));
vi.mock('../../contexts/OrgContext', () => ({ useOrg: () => ({ org: { id: 'o1', slug: 'sami' }, paymentMethods: ['Cash'], orgSettings: {}, staffLabel: 'Therapist', staffLabelPlural: 'Therapists', multiServiceBookings: false }) }));
// The guard runs the write once, with an override reason the way a confirmed prompt would hand one back.
vi.mock('../../contexts/AvailabilityOverrideContext', () => ({ useAvailabilityGuard: () => ({ guard: async (run) => run('because'), canOverride: true }) }));
// The shared services list (lib/pickerData): which service is a combo. list.ready false = not loaded yet.
const picker = vi.hoisted(() => ({ data: [{ id: 'svc-combo', is_combo: true }, { id: 'svc-plain', is_combo: false }], ready: true }));
vi.mock('../../lib/pickerData', () => ({ usePickerList: () => picker }));
vi.mock('../../hooks/useBlockOverlap', () => ({ useBlockOverlap: () => ({ message: null }), useDayBlocks: () => [] }));
vi.mock('../../hooks/useDayAvailability', () => ({ useDayAvailability: () => ({ ready: false, bookings: [], offById: {} }) }));
// steps.byId[bookingId] = the steps, or 'pending' (a read that has not answered yet; steps.release[bookingId]() answers it)
const steps = vi.hoisted(() => ({ byId: {}, release: {} }));
// the service id the (mocked) panel read reports for the booking; null = the booking's own serviceId
const panelSvc = vi.hoisted(() => ({ id: null }));
const save = vi.hoisted(() => ({ calls: [], results: {} }));
vi.mock('../../services/api', async (importOriginal) => ({
  ...(await importOriginal()),
  getBookingPanel: vi.fn(async ({ booking }) => ({ data: { block: [rowOf(booking)], related: [], siblings: [], due: { bookings: [] }, creator: null, referral: null, productSales: [], isFirstBooking: false, membership: null, memberCtx: {}, hasInvoice: false }, error: null })),
  fetchMemberDiscountContext: vi.fn(async () => ({ data: null })),
  fetchDiscountApprovers: vi.fn(async () => ({ data: [] })),
  // No request leaves the test (these two used to reach the local database, which made timing depend on the machine).
  acknowledgeBooking: vi.fn(async () => ({ data: null, error: null })),
  fetchBookingCreator: vi.fn(async () => ({ data: null, error: null })),
  fetchComboSteps: vi.fn((id) => {
    if (steps.failNext) return Promise.resolve({ data: null, error: { message: 'Failed to fetch' } });
    const r = steps.byId[id];
    if (r === 'pending') return new Promise((res) => { steps.release[id] = () => res({ data: steps.late[id], error: null }); });
    return Promise.resolve({ data: r || [], error: null });
  }),
  assignComboLine: vi.fn(async (args) => { save.calls.push(args); return save.results[args.itemId] || { data: {}, error: null }; }),
}));
steps.late = {};
import { MemoryRouter } from 'react-router-dom';
import BookingActionModal from './BookingActionModal';
import { fetchComboSteps } from '../../services/api';

beforeAll(() => {
  window.ResizeObserver = window.ResizeObserver || class { observe() {} unobserve() {} disconnect() {} };
  globalThis.ResizeObserver = window.ResizeObserver;
  window.matchMedia = window.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  window.HTMLElement.prototype.scrollIntoView = window.HTMLElement.prototype.scrollIntoView || (() => {});
});
beforeEach(() => { picker.ready = true; vi.mocked(fetchComboSteps).mockClear(); steps.byId = {}; steps.release = {}; steps.late = {}; steps.failNext = false; panelSvc.id = null; save.calls = []; save.results = {}; });
afterEach(cleanup);

function rowOf(b) {
  return { id: b.bookingId, booking_number: b.id, visit_id: 'v', status: b.status === 'in-progress' ? 'In-Progress' : 'Confirmed', payment_status: 'unpaid', date: '2026-12-17', start_time: '11:00:00', end_time: '12:00:00', base_amount: 100, discount_amount: 0, final_amount: 100, service_id: panelSvc.id ?? b.serviceId, therapist_id: null, service: { name: 'Combo', duration_minutes: 60 }, booking_therapists: [], payments: [], payment_refunds: [] };
}
const view = (id, status = 'confirmed', extra = {}) => ({
  id: `BK-${id}`, bookingId: id, visitId: 'v', customerName: 'Sita', customerPhone: '+9779800000000', service: 'Combo', serviceId: 'svc-combo', isCombo: true, duration: '60 min', serviceMinutes: 60,
  date: '2026-12-17', time: '11:00', startTime: '11:00:00', endTime: '12:00:00', status, paymentStatus: 'unpaid', baseAmount: 100, discountAmount: 0, finalAmount: 100,
  amountPaid: 0, amountDue: 100, therapists: [], therapist: null, payments: [], isLocked: false, ...extra,
});
const step = (id, name, start, staff) => ({
  id, service_id: `sv-${id}`, therapist_id: staff, room_id: null, start_time: start, end_time: null,
  service: { name, duration_minutes: 30, requires_therapist: true }, room: null, therapist: staff ? { id: staff, name: 'Tara' } : null,
});
const ui = (booking, dayBookings) => <MemoryRouter><BookingActionModal isOpen={!!booking} booking={booking} dayBookings={dayBookings} therapists={[{ id: 't1', name: 'Tara' }, { id: 't2', name: 'Sami' }]} rooms={[]} services={[]} userRole="manager" onClose={() => {}} initialTab="assign" variant="panel" onRefreshBooking={vi.fn()} onRecordPayment={vi.fn()} onGroupPaymentRecorded={vi.fn()} /></MemoryRouter>;
const saveBtn = () => screen.getAllByText(/Save assignment/i)[0].closest('button');
// Wait for the rows, then let React's passive effects of that render run. Interacting before they have run is a harness race: the TimeBox's
// mount effect (re-seeding its draft from the value) then lands AFTER the typed hour and silently undoes it. A user cannot type that fast.
const rowsReady = async (n) => {
  await waitFor(() => expect(document.querySelectorAll('[data-combo-step]').length).toBe(n));
  await act(async () => {});
};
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
    await rowsReady(2);
    expect(document.querySelector('[data-staff-rows]')).toBeNull();
    unmount();
    render(ui(view('n1', 'confirmed', { serviceId: 'svc-plain', isCombo: false })));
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
    await rowsReady(2);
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
    await rowsReady(2);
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
    await rowsReady(2);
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
    await rowsReady(1);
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

  it('opening the Assign tab of a normal booking makes NO fetchComboSteps call', async () => {
    // from the calendar (card says not a combo) and from any other entry (no flag: the services list says so)
    const { unmount } = render(ui(view('n1', 'confirmed', { serviceId: 'svc-plain', isCombo: false })));
    await waitFor(() => expect(document.querySelector('[data-staff-rows]')).toBeTruthy());
    unmount();
    render(ui(view('n2', 'confirmed', { serviceId: 'svc-plain', isCombo: undefined })));
    await waitFor(() => expect(document.querySelector('[data-staff-rows]')).toBeTruthy());
    expect(fetchComboSteps).not.toHaveBeenCalled();
  });

  it('a combo with no calendar flag is known from the services list, and waits on the list instead of guessing', async () => {
    steps.byId.c1 = [step('a', 'Face', '11:00:00', 't1')];
    picker.ready = false; picker.data = null;
    const { rerender } = render(ui(view('c1', 'confirmed', { isCombo: undefined })));
    await waitFor(() => expect(document.querySelector('[data-combo-loading]')).toBeTruthy());
    expect(document.querySelector('[data-staff-rows]')).toBeNull();
    expect(fetchComboSteps).not.toHaveBeenCalled();
    picker.ready = true; picker.data = [{ id: 'svc-combo', is_combo: true }, { id: 'svc-plain', is_combo: false }];
    rerender(ui(view('c1', 'confirmed', { isCombo: undefined })));
    await rowsReady(1);
  });

  it('the steps are read again after an outside change (a drag on the calendar), and a stale edit is not re-sent', async () => {
    const day = (therapist, start) => [{ id: 'c1', booking_combo_items: [{ id: 'a', therapist_id: therapist, room_id: null, start_time: start }] }];
    steps.byId.c1 = [step('a', 'Face', '11:00:00', 't1')];
    const { rerender } = render(ui(view('c1'), day('t1', '11:00:00')));
    await rowsReady(1);
    const times = () => [...document.querySelectorAll('[data-step-time]')].map((n) => n.textContent).join('|');
    expect(times()).toMatch(/11:00.*11:30/);
    setHour('a', '9'); // an unsaved edit of the START only
    await waitFor(() => expect(times()).toMatch(/9:00.*9:30/));
    const reads = fetchComboSteps.mock.calls.length;
    steps.byId.c1 = [step('a', 'Face', '14:00:00', 't2')]; // someone dragged it to T2 at 2pm meanwhile
    rerender(ui(view('c1'), day('t2', '14:00:00')));
    await waitFor(() => expect(fetchComboSteps.mock.calls.length).toBeGreaterThan(reads));
    await waitFor(() => expect(document.body.textContent).toMatch(/Sami/)); // the row now shows the dragged person
    expect(times()).toMatch(/9:00.*9:30/); // the edit is kept
    fireEvent.click(saveBtn());
    await waitFor(() => expect(save.calls.length).toBe(1));
    // only the edited field is sent: the stale person / room are not written back over the drag
    expect(save.calls[0]).toEqual({ itemId: 'a', therapistId: undefined, roomId: undefined, startTime: '09:00', overrideReason: 'because' });
  });

  it('a failed RE-read keeps the steps and Save; the booking-level rows are never shown for a combo', async () => {
    const day = (start) => [{ id: 'c1', booking_combo_items: [{ id: 'a', therapist_id: 't1', room_id: null, start_time: start }] }];
    steps.byId.c1 = [step('a', 'Face', '11:00:00', 't1')];
    const { rerender } = render(ui(view('c1'), day('11:00:00')));
    await rowsReady(1);
    setHour('a', '9');
    steps.failNext = true;
    const reads = fetchComboSteps.mock.calls.length;
    rerender(ui(view('c1'), day('11:15:00'))); // the day data changed -> a re-read, which fails
    await waitFor(() => expect(fetchComboSteps.mock.calls.length).toBeGreaterThan(reads));
    await waitFor(() => expect(document.querySelector('[data-combo-stale]')).toBeTruthy());
    expect(document.querySelectorAll('[data-combo-step]').length).toBe(1);   // rows kept
    expect(document.querySelector('[data-staff-rows]')).toBeNull();           // never the booking-level rows
    expect(saveBtn().disabled).toBe(false);                                   // Save kept, with the edit
  });

  it('a combo whose FIRST read fails shows a retry line, no booking-level rows and no Save; Retry recovers', async () => {
    steps.failNext = true;
    steps.byId.c1 = [step('a', 'Face', '11:00:00', 't1')];
    render(ui(view('c1')));
    await waitFor(() => expect(document.querySelector('[data-combo-failed]')).toBeTruthy());
    expect(document.querySelector('[data-staff-rows]')).toBeNull();
    expect(screen.queryAllByText(/Save assignment/i).length).toBe(0);
    steps.failNext = false;
    fireEvent.click(screen.getByText('Retry'));
    await rowsReady(1);
    expect(document.querySelector('[data-combo-failed]')).toBeNull();
  });

  it('Retry after a failed Save sends the CURRENT picks, not the ones from the failed attempt', async () => {
    steps.byId.c1 = [step('a', 'Face', '11:00:00', 't1'), step('b', 'Foot', '11:30:00', 't1')];
    save.results.b = { data: null, error: { code: 'SOMETHING_ODD', message: 'boom' } };   // an unknown code: the guide card offers "Try again"
    render(ui(view('c1')));
    await rowsReady(2);
    setHour('b', '10');
    await waitFor(() => expect(saveBtn().disabled).toBe(false));
    fireEvent.click(saveBtn());
    await screen.findByText(/Not saved for Foot/);
    expect(save.calls.map((c) => [c.itemId, c.startTime])).toEqual([['b', '10:30']]);
    setHour('b', '9');                                    // edited AFTER the failure
    save.results.b = undefined;
    fireEvent.click(screen.getAllByRole('button', { name: /^try again$/i })[0]);
    await waitFor(() => expect(save.calls.length).toBe(2));
    expect(save.calls[1]).toMatchObject({ itemId: 'b', startTime: '09:30' });
  });

  it('a combo whose calendar card says isCombo:false (a login with details hidden gets no step rows) is still recognised from its service', async () => {
    steps.byId.c1 = [step('a', 'Face', '11:00:00', 't1')];
    render(ui(view('c1', 'confirmed', { isCombo: false })));   // serviceId svc-combo = is_combo in the services list
    await rowsReady(1);
    expect(document.querySelector('[data-staff-rows]')).toBeNull();
  });

  it('a calendar card carries no service id: the panel\'s own read supplies it (details-hidden login, card says isCombo:false)', async () => {
    steps.byId.c1 = [step('a', 'Face', '11:00:00', 't1')];
    panelSvc.id = 'svc-combo';
    render(ui(view('c1', 'confirmed', { isCombo: false, serviceId: undefined })));
    await rowsReady(1);
    expect(document.querySelector('[data-staff-rows]')).toBeNull();
    // and a plain booking in the same situation makes no steps read
    cleanup(); fetchComboSteps.mockClear(); panelSvc.id = 'svc-plain';
    render(ui(view('n1', 'confirmed', { isCombo: false, serviceId: undefined })));
    await waitFor(() => expect(document.querySelector('[data-staff-rows]')).toBeTruthy());
    expect(fetchComboSteps).not.toHaveBeenCalled();
  });
});
