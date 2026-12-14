// @vitest-environment jsdom
// ZNLY-666: touch move mode in useCalendarDnd: draft drops keep the FIRST origin, a drop back on the origin clears, Cancel puts it back,
// the dialog stays hidden while a draft exists, a change to the picked booking cancels it (+ toast), a shared booking keeps its column.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

vi.mock('../../../../../services/api', () => ({ updateBlock: vi.fn(), rescheduleBooking: vi.fn(), assignTherapist: vi.fn(), updateTherapistTime: vi.fn(), SEEN_COLUMNS: ['date', 'start_time', 'end_time', 'therapist_id', 'room_id', 'status', 'payment_status'] }));
vi.mock('../CalendarGrid', () => ({ HOUR_HEIGHT: 72 }));
vi.mock('../refreshLight', () => ({ refreshLight: vi.fn() }));
vi.mock('../../../../../contexts/AvailabilityOverrideContext', () => ({ useAvailabilityGuard: () => ({ guard: (run) => run(undefined) }) }));

import { useCalendarDnd } from './useCalendarDnd';

const bk = (over = {}) => ({ id: 'b1', bookingId: 'b1', customerName: 'Walk-in', date: '2026-12-12', startTime: '09:00', endTime: '09:45', therapistId: 'tA', status: 'Confirmed', ...over });
const raw = (over = {}) => ({ id: 'b1', date: '2026-12-12', start_time: '09:00', end_time: '09:45', therapist_id: 'tA', status: 'Confirmed', booking_therapists: [], ...over });
const data = (bookings) => ({ therapists: [{ id: 'tA', name: 'Asha' }, { id: 'tB', name: 'Mina' }], rooms: [], bookings, blockOccurrences: [], transferOccurrences: [] });

let releases;
const setup = (rawBookings = [raw()], bookingProps = {}) => {
  releases = [];
  const holdBooking = vi.fn(() => { const r = vi.fn(); releases.push(r); return r; });
  const showToast = vi.fn();
  const gridRef = { current: { getBoundingClientRect: () => ({ top: 0 }), dataset: { hourHeight: '72', openHour: '9' } } };
  const props = { calendarData: data(rawBookings), rawCalendarData: data(rawBookings), setCalendarData: vi.fn(), holdBooking, columnMode: 'therapist', refreshCalendar: vi.fn(), showToast, gridRef, getSelectedBookingsRef: { current: () => [] } };
  const hook = renderHook((p) => useCalendarDnd(p), { initialProps: props });
  return { hook, props, holdBooking, showToast, booking: bk(bookingProps) };
};
// drop the picked card at `hour:00` (grid is 72 px per hour from 9:00) in column colId; the finger grabs it by its top edge
const drop = (hook, booking, hour, colId, id = 'b1__tA', { delta } = {}) => {
  const y0 = (Number(booking.startTime.slice(0, 2)) - 9 + Number(booking.startTime.slice(3, 5)) / 60) * 72; const y1 = (hour - 9) * 72;
  const activatorEvent = { clientY: y0, type: 'touchstart', touches: [{ identifier: 7, clientY: y0 }], target: { closest: () => ({}) } };
  act(() => hook.result.current.handleDragStart({ active: { id, data: { current: { booking, type: 'booking' } } }, activatorEvent }));
  act(() => { const ev = new Event('touchmove'); ev.touches = [{ identifier: 7, clientX: 0, clientY: y1 }]; document.dispatchEvent(ev); }); // the finger that started it (jsdom builds no Touch objects)
  act(() => hook.result.current.handleDragEnd({ active: { id, data: { current: { booking, type: 'booking' } } }, activatorEvent, delta: delta || { x: 0, y: y1 - y0 || 8 }, over: { data: { current: { day: '2026-12-12', colId, openHour: 9 } } } }));
};

describe('touch move mode', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('three drops keep the first origin; the dialog stays hidden while it is a draft', () => {
    const { hook, booking } = setup();
    act(() => hook.result.current.pickBooking(booking, 'b1__tA'));
    drop(hook, booking, 11, 'tB');
    const held = { ...booking, startTime: '11:00', endTime: '11:45', therapistId: 'tB' }; // the card drawn at its held spot
    drop(hook, held, 13, 'tA');
    drop(hook, { ...held, startTime: '13:00', endTime: '13:45', therapistId: 'tA' }, 14, 'tB');
    const p = hook.result.current.pendingReassign;
    expect(p.draft).toBe(true);
    expect(p.sourceColId).toBe('tA'); // from where it started, never from the held spot
    expect(p.booking.startTime).toBe('09:00');
    expect(p.newStartTime).toBe('14:00');
    expect(p.targetColId).toBe('tB');
  });

  it('a drop back on the origin clears the draft and releases the hold', () => {
    const { hook, booking } = setup();
    act(() => hook.result.current.pickBooking(booking, 'b1__tA'));
    drop(hook, booking, 11, 'tB');
    expect(hook.result.current.pendingReassign.draft).toBe(true);
    drop(hook, { ...booking, startTime: '11:00', therapistId: 'tB' }, 9, 'tA');
    expect(hook.result.current.pendingReassign).toBe(null);
    expect(releases.every((r) => r.mock.calls.length === 1 && r.mock.calls[0][0] === false)).toBe(true);
  });

  it('Cancel after several drops releases every hold (the card is back exactly) and ends move mode', () => {
    const { hook, booking } = setup();
    act(() => hook.result.current.pickBooking(booking, 'b1__tA'));
    drop(hook, booking, 11, 'tB');
    drop(hook, { ...booking, startTime: '11:00', therapistId: 'tB' }, 12, 'tB');
    act(() => hook.result.current.cancelMove());
    expect(hook.result.current.pendingReassign).toBe(null);
    expect(hook.result.current.picked).toBe(null);
    expect(releases.length).toBe(2);
    expect(releases.every((r) => r.mock.calls.length === 1 && r.mock.calls[0][0] === false)).toBe(true);
  });

  it('Confirm opens the dialog (draft false); the dialog\'s Cancel goes back to the draft', () => {
    const { hook, booking } = setup();
    act(() => hook.result.current.pickBooking(booking, 'b1__tA'));
    drop(hook, booking, 11, 'tB');
    act(() => hook.result.current.confirmMove());
    expect(hook.result.current.pendingReassign.draft).toBe(false);
    act(() => hook.result.current.backToDraft());
    expect(hook.result.current.pendingReassign.draft).toBe(true);
    expect(hook.result.current.picked).not.toBe(null);
  });

  it('a change to the picked booking from elsewhere cancels the move and says so', () => {
    const { hook, props, showToast, booking } = setup();
    act(() => hook.result.current.pickBooking(booking, 'b1__tA'));
    drop(hook, booking, 11, 'tB');
    hook.rerender({ ...props, rawCalendarData: data([raw({ start_time: '10:00', end_time: '10:45' })]) });
    expect(hook.result.current.picked).toBe(null);
    expect(hook.result.current.pendingReassign).toBe(null);
    expect(showToast).toHaveBeenCalledWith('This booking just changed. Move it again.', 'info');
  });

  it('a refresh with the same data does not cancel', () => {
    const { hook, props, showToast, booking } = setup();
    act(() => hook.result.current.pickBooking(booking, 'b1__tA'));
    hook.rerender({ ...props, rawCalendarData: data([raw()]) });
    expect(hook.result.current.picked).not.toBe(null);
    expect(showToast).not.toHaveBeenCalled();
  });

  it('a shared booking keeps the column the drag started from', () => {
    const shared = { isShared: true, _colTherapistId: 'tA' };
    const { hook, booking } = setup([raw({ booking_therapists: [{ therapist_id: 'tA' }, { therapist_id: 'tC' }] })], shared);
    act(() => hook.result.current.pickBooking(booking, 'b1__tA'));
    drop(hook, booking, 9, 'tB'); // same time, another column
    const held = { ...booking, _colTherapistId: 'tB' };
    drop(hook, held, 10, 'tB');
    const p = hook.result.current.pendingReassign;
    expect(p.sourceColId).toBe('tA');
    expect(p.isSharedReassign).toBe(true);
    expect(p.therapistIdsBefore).toEqual(['tA', 'tC']);
  });

  it('S1: a shared booking\'s second drag (drag id now carries the new column) is still read from the original column', () => {
    const shared = { isShared: true, _colTherapistId: 'tA' };
    const { hook, booking } = setup([raw({ booking_therapists: [{ therapist_id: 'tA' }, { therapist_id: 'tC' }] })], shared);
    act(() => hook.result.current.pickBooking(booking, 'b1__tA'));
    drop(hook, booking, 9, 'tB');
    drop(hook, { ...booking, _colTherapistId: 'tB' }, 11, 'tB', 'b1__tB'); // real id shape after the first draft
    const p = hook.result.current.pendingReassign;
    expect(p.sourceColId).toBe('tA');
    expect(p.targetColId).toBe('tB');
    expect(p.isSharedReassign).toBe(true);
    expect(p.newStartTime).toBe('09:00'); // a shared booking's time never moves by drag
  });

  it('S2: a hold on another card sends the first home (no dialog) and picks the second', () => {
    const { hook, booking, props } = setup([raw(), raw({ id: 'b2' })]);
    act(() => hook.result.current.pickBooking(booking, 'b1__tA'));
    drop(hook, booking, 11, 'tB');
    const b2 = bk({ id: 'b2', bookingId: 'b2' });
    act(() => hook.result.current.handleDragStart({ active: { id: 'b2__tA', data: { current: { booking: b2, type: 'booking' } } }, activatorEvent: { clientY: 0, type: 'touchstart', touches: [{ identifier: 1, clientY: 0 }], target: { closest: () => ({}) } } }));
    expect(hook.result.current.picked.bookingId).toBe('b2');
    expect(hook.result.current.pendingReassign).toBe(null);
    expect(releases[0]).toHaveBeenCalledWith(false);
  });

  it('S4: a finger that drifted under 8 px makes no draft (the snap stays the desktop floor to 5 minutes)', () => {
    const { hook, booking } = setup();
    act(() => hook.result.current.pickBooking(booking, 'b1__tA'));
    act(() => hook.result.current.handleDragStart({ active: { id: 'b1__tA', data: { current: { booking, type: 'booking' } } }, activatorEvent: { clientY: 0, type: 'touchstart', touches: [{ identifier: 1, clientY: 0 }], target: { closest: () => ({}) } } }));
    act(() => { document.dispatchEvent(new TouchEvent('touchmove', { touches: [{ identifier: 1, clientY: -1 }] })); });
    act(() => hook.result.current.handleDragEnd({ active: { id: 'b1__tA', data: { current: { booking, type: 'booking' } } }, delta: { x: 0, y: -1 }, activatorEvent: { type: 'touchstart' }, over: { data: { current: { day: '2026-12-12', colId: 'tA', openHour: 9 } } } }));
    expect(hook.result.current.pendingReassign).toBe(null);
    drop(hook, booking, 9 + (7 / 72), 'tA'); // a real finger: 7 px is rejected
    expect(hook.result.current.pendingReassign).toBe(null);
    // 72 px/h, nearest-5 snap as on desktop: 8.1 px = 6.75 min -> 09:05 (8 px is the smallest a finger may move; float rounding makes 8 / 72 land just under)
    drop(hook, booking, 9 + (8.1 / 72), 'tA');
    expect(hook.result.current.pendingReassign.newStartTime).toBe('09:05');
  });

  it('A2: a stale multi-select never saves a touch move; a shared same-column drop changes nothing and says where to change the time', async () => {
    const api = await import('../../../../../services/api');
    const shared = { isShared: true, _colTherapistId: 'tA' };
    const { hook, props, booking, showToast } = setup([raw({ booking_therapists: [{ therapist_id: 'tA' }, { therapist_id: 'tC' }] })], shared);
    hook.rerender({ ...props, getSelectedBookingsRef: { current: () => [{ ...booking, _colTherapistId: 'tA' }] } }); // the booking is still selected from a Ctrl-click
    act(() => hook.result.current.pickBooking(booking, 'b1__tA'));
    drop(hook, booking, 11, 'tA');
    expect(api.updateTherapistTime).not.toHaveBeenCalled();
    expect(api.rescheduleBooking).not.toHaveBeenCalled();
    expect(hook.result.current.pendingReassign).toBe(null);
    expect(showToast).toHaveBeenCalledWith("A booking with more than one staff member can't change time by dragging yet.", 'info');
  });

  it('ZNLY-707: a mouse drag of a Ctrl-selected shared card in its own column writes nothing and says where to change the time', async () => {
    const api = await import('../../../../../services/api');
    const shared = { isShared: true, _colTherapistId: 'tA' };
    const { hook, props, booking, showToast } = setup([raw({ booking_therapists: [{ therapist_id: 'tA' }, { therapist_id: 'tC' }] })], shared);
    hook.rerender({ ...props, getSelectedBookingsRef: { current: () => [{ ...booking, _colTherapistId: 'tA' }, { ...booking, _colTherapistId: 'tC' }] } });
    const active = { id: 'b1__tA', data: { current: { booking, type: 'booking' } } };
    const activatorEvent = { clientY: 0, type: 'pointerdown', target: { closest: () => ({ getBoundingClientRect: () => ({ top: 0 }) }) } };
    act(() => hook.result.current.handleDragStart({ active, activatorEvent }));
    act(() => { const ev = new Event('pointermove'); ev.pointerType = 'mouse'; ev.clientY = 144; document.dispatchEvent(ev); }); // the mouse is two hours below the card's top
    act(() => hook.result.current.handleDragEnd({ active, activatorEvent, delta: { x: 0, y: 144 }, over: { data: { current: { day: '2026-12-12', colId: 'tA', openHour: 9 } } } }));
    expect(api.updateTherapistTime).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith("A booking with more than one staff member can't change time by dragging yet.", 'info');
  });

  it('A4: the page going hidden cancels a draft but not an open confirm', () => {
    const { hook, booking } = setup();
    act(() => hook.result.current.pickBooking(booking, 'b1__tA'));
    drop(hook, booking, 11, 'tB');
    act(() => hook.result.current.confirmMove()); // the dialog is open
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(hook.result.current.picked).not.toBe(null);
    act(() => hook.result.current.backToDraft());
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(hook.result.current.picked).toBe(null);
    delete document.hidden;
  });

  it('A9: a different row order from the server is not a change', () => {
    const rows = [{ therapist_id: 'tA', start_time: '09:00', end_time: '09:45' }, { therapist_id: 'tC', start_time: '09:00', end_time: '09:45' }];
    const { hook, props, showToast, booking } = setup([raw({ booking_therapists: rows })]);
    act(() => hook.result.current.pickBooking(booking, 'b1__tA'));
    hook.rerender({ ...props, rawCalendarData: data([raw({ booking_therapists: [...rows].reverse() })]) });
    expect(hook.result.current.picked).not.toBe(null);
    expect(showToast).not.toHaveBeenCalled();
  });

  // CodeRabbit #601 (Major): a shared card carries the PERSON's own times; the booking's time moves only by the card's own movement.
  describe('shared booking: people-only vs combined move', () => {
    const sharedRaw = () => raw({ start_time: '10:00', end_time: '12:00', booking_therapists: [{ therapist_id: 'tA', start_time: '11:00', end_time: '12:00' }, { therapist_id: 'tC', start_time: '10:00', end_time: '11:00' }] });
    const card = { isShared: true, _colTherapistId: 'tA', startTime: '11:00', endTime: '12:00', _bookingStartTime: '10:00', _bookingEndTime: '12:00' };
    const run = async (hour, consolidate) => {
      const api = await import('../../../../../services/api');
      api.assignTherapist.mockResolvedValue({ data: {} });
      const raws = consolidate ? raw({ start_time: '10:00', end_time: '12:00', booking_therapists: [{ therapist_id: 'tA' }, { therapist_id: 'tB' }] }) : sharedRaw();
      const { hook, booking } = setup([raws], card);
      drop(hook, booking, hour, consolidate ? 'tB' : 'tB');
      act(() => hook.result.current.confirmMove());
      await act(async () => { await hook.result.current.handleConfirmReassign(); });
      return { api, p: hook.result.current };
    };
    it('P1: dragging A sideways at the same time sends no time (booking stays 10:00-12:00)', async () => {
      const { api } = await run(11, false);
      const args = api.assignTherapist.mock.calls[0][0];
      expect(args.newStartTime).toBeUndefined();
      expect(args.newDate).toBeUndefined();
    });
    it('P2: a shared drop in another column at ANOTHER time still sends no time (people only)', async () => {
      const { api, p } = await run(13, false);
      const args = api.assignTherapist.mock.calls[0][0];
      expect(args.newStartTime).toBeUndefined();
      expect(args.newDate).toBeUndefined();
      expect(p).toBeTruthy();
    });
    it('P3: consolidation sideways sends no time either', async () => {
      const { api } = await run(11, true);
      expect(api.assignTherapist.mock.calls[0][0].newStartTime).toBeUndefined();
    });
    it('P4: the held card and the dialog show the dragged person\'s own slice (11:00-12:00, what the new person takes), whatever the drop time', () => {
      const { hook, booking } = setup([sharedRaw()], card);
      drop(hook, booking, 14, 'tB');
      const pend = hook.result.current.pendingReassign;
      expect(pend.newStartTime).toBe('11:00');
      expect(pend.newEndTime).toBe('12:00');
      expect(pend.timeChanged).toBe(false);
    });
  });
  describe('shared swap list order (migration 507)', () => {
    const rawBM = () => raw({ start_time: '13:00', end_time: '15:00', therapist_id: 'tM', booking_therapists: [{ therapist_id: 'tB', start_time: '14:00', end_time: '15:00' }, { therapist_id: 'tM', start_time: '13:00', end_time: '15:00' }] });
    it('S1: junction [B, M], main M: dragging B to N sends [M, N] (main first)', async () => {
      const api = await import('../../../../../services/api');
      api.assignTherapist.mockResolvedValue({ data: {} });
      const card = { isShared: true, _colTherapistId: 'tB', startTime: '14:00', endTime: '15:00', _bookingStartTime: '13:00', _bookingEndTime: '15:00' };
      const { hook, booking } = setup([rawBM()], card);
      drop(hook, booking, 14, 'tN');
      expect(hook.result.current.pendingReassign.newStartTime).toBe('14:00'); // the replaced person's own slice
      act(() => hook.result.current.confirmMove());
      await act(async () => { await hook.result.current.handleConfirmReassign(); });
      expect(api.assignTherapist.mock.calls.at(-1)[0].therapistIds).toEqual(['tM', 'tN']);
    });
    it('S2: dragging the MAIN card shows the booking time (what the new main takes)', () => {
      const card = { isShared: true, _isMainCard: true, _colTherapistId: 'tM', startTime: '13:30', endTime: '14:30', _bookingStartTime: '13:00', _bookingEndTime: '15:00' };
      const { hook, booking } = setup([rawBM()], card);
      drop(hook, booking, 14, 'tN');
      expect(hook.result.current.pendingReassign.newStartTime).toBe('13:00');
      expect(hook.result.current.pendingReassign.newEndTime).toBe('15:00');
    });
  });
  it('a mouse drag of booking B never takes the snapshot of the picked booking A', () => {
    const rawA = raw({ id: 'bA', start_time: '09:00', end_time: '09:45' }); const rawB = raw({ id: 'bB', start_time: '11:00', end_time: '11:45' });
    const { hook } = setup([rawA, rawB]);
    act(() => hook.result.current.pickBooking(bk({ id: 'bA', bookingId: 'bA' }), 'bA__tA'));
    const b = bk({ id: 'bB', bookingId: 'bB', startTime: '11:00', endTime: '11:45' });
    act(() => hook.result.current.setPendingReassign({ booking: b, bookingId: 'bB', newDate: '2026-12-12', newStartTime: '12:00', newEndTime: '12:45', targetColId: 'tB', sourceColId: 'tA', type: 'therapist' }));
    expect(hook.result.current.pendingReassign.seen.start_time).toBe('11:00');
  });

  // CodeRabbit #603
  describe('round 2: card identity, same-column shared drafts, cancelled picks, overflow rows', () => {
    const rows = [{ therapist_id: 'tA', start_time: '12:00', end_time: '13:00' }, { therapist_id: 'tC', start_time: '12:15', end_time: '12:45' }];
    const rawShared = () => raw({ start_time: '12:00', end_time: '13:00', booking_therapists: rows });
    const cardOf = (col, st, en) => bk({ isShared: true, _colTherapistId: col, startTime: st, endTime: en, _bookingStartTime: '12:00', _bookingEndTime: '13:00' });
    it('R1: holding card B of an already picked booking picks B (its own origin), not A', () => {
      const { hook } = setup([rawShared()]);
      const A = cardOf('tA', '12:00', '13:00'); const B = cardOf('tC', '12:15', '12:45');
      act(() => hook.result.current.pickBooking(A, 'b1__tA'));
      act(() => hook.result.current.handleDragStart({ active: { id: 'b1__tC', data: { current: { booking: B, type: 'booking' } } }, activatorEvent: { clientY: 0, type: 'touchstart', touches: [{ identifier: 1, clientY: 0 }], target: { closest: () => ({}) } } }));
      expect(hook.result.current.picked.cardKey).toBe('b1__tC');
      expect(hook.result.current.picked.origin.booking._colTherapistId).toBe('tC');
    });
    it('R2: a shared drop in the same column at another time stages nothing and shows the hint', () => {
      const { hook, showToast } = setup([rawShared()]);
      const B = cardOf('tC', '12:15', '12:45');
      act(() => hook.result.current.pickBooking(B, 'b1__tC'));
      drop(hook, B, 13.25, 'tC', 'b1__tC');
      expect(hook.result.current.pendingReassign).toBe(null);
      expect(showToast).toHaveBeenCalledWith("A booking with more than one staff member can't change time by dragging yet.", 'info');
    });
    it('R3: a pick cancelled by a refresh while the finger is still down stages nothing when it lifts', () => {
      const { hook, props } = setup([rawShared()]);
      const B = cardOf('tC', '12:15', '12:45');
      act(() => hook.result.current.pickBooking(B, 'b1__tC'));
      const activatorEvent = { clientY: 0, type: 'touchstart', touches: [{ identifier: 3, clientY: 0 }], target: { closest: () => ({}) } };
      act(() => hook.result.current.handleDragStart({ active: { id: 'b1__tC', data: { current: { booking: B, type: 'booking' } } }, activatorEvent }));
      hook.rerender({ ...props, rawCalendarData: data([raw({ start_time: '10:00', end_time: '11:00', booking_therapists: rows })]) }); // a colleague moved it
      expect(hook.result.current.picked).toBe(null);
      act(() => hook.result.current.handleDragEnd({ active: { id: 'b1__tC', data: { current: { booking: B, type: 'booking' } } }, activatorEvent, delta: { x: 0, y: 40 }, over: { data: { current: { day: '2026-12-12', colId: 'tB', openHour: 9 } } } }));
      expect(hook.result.current.pendingReassign).toBe(null);
    });
    it('R4: an overflow row (data-hold-drag, not a card) is picked like a card, so the move bar names the booking that moves', () => {
      const { hook, booking } = setup([raw(), raw({ id: 'b2' })]);
      act(() => hook.result.current.pickBooking(booking, 'b1__tA'));
      const b2 = bk({ id: 'b2', bookingId: 'b2' });
      act(() => hook.result.current.handleDragStart({ active: { id: 'b2__tA', data: { current: { booking: b2, type: 'booking' } } }, activatorEvent: { clientY: 0, type: 'touchstart', touches: [{ identifier: 1, clientY: 0 }], target: { closest: (sel) => (sel.includes('data-hold-drag') ? {} : null) } } }));
      expect(hook.result.current.picked.bookingId).toBe('b2');
    });
  });
});
