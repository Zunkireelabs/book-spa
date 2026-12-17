// @vitest-environment jsdom
// ZNLY-791: dragging ONE step of a combo booking. A step is its own drag target: touch hold must not enter the booking-keyed pick mode,
// the drop stages isComboLine with the step's id, the held patch changes that step only, and Confirm calls assignComboLine.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

vi.mock('../../../../../services/api', () => ({ updateBlock: vi.fn(), rescheduleBooking: vi.fn(), assignTherapist: vi.fn(), assignComboLine: vi.fn(async () => ({ data: { bookingId: 'b1', itemId: 'i0' }, error: null })), updateTherapistTime: vi.fn(), SEEN_COLUMNS: ['date', 'start_time', 'end_time', 'therapist_id', 'room_id', 'status', 'payment_status', 'is_locked'] }));
vi.mock('../CalendarGrid', () => ({ HOUR_HEIGHT: 72 }));
vi.mock('../refreshLight', () => ({ refreshLight: vi.fn() }));
vi.mock('../../../../../contexts/AvailabilityOverrideContext', () => ({ useAvailabilityGuard: () => ({ guard: (run) => run(undefined) }) }));

import { useCalendarDnd } from './useCalendarDnd';
import { assignComboLine } from '../../../../../services/api';
import { applyHolds } from '../heldBookings';

const rawCombo = () => ({ id: 'b1', date: '2026-12-12', start_time: '09:00', end_time: '10:00', therapist_id: null, status: 'Confirmed', booking_therapists: [],
  booking_combo_items: [
    { id: 'i0', display_order: 0, therapist_id: null, start_time: '09:00', end_time: '09:30' },
    { id: 'i1', display_order: 1, therapist_id: null, start_time: '09:30', end_time: '10:00' }] });
const card = (over = {}) => ({ id: 'b1', bookingId: 'b1', comboItemId: 'i1', isCombo: true, date: '2026-12-12', startTime: '09:30', endTime: '10:00', therapistId: null, _colTherapistId: 'unassigned', _comboIndex: 1, status: 'Confirmed', ...over });
const data = (bookings) => ({ therapists: [{ id: 'tA', name: 'Asha' }, { id: 'tB', name: 'Mina' }], rooms: [], bookings, blockOccurrences: [], transferOccurrences: [] });

const setup = () => {
  const holdBooking = vi.fn(() => vi.fn());
  const showToast = vi.fn();
  const gridRef = { current: { getBoundingClientRect: () => ({ top: 0 }), dataset: { hourHeight: '72', openHour: '9' } } };
  const props = { calendarData: data([rawCombo()]), rawCalendarData: data([rawCombo()]), setCalendarData: vi.fn(), holdBooking, columnMode: 'therapist', refreshCalendar: vi.fn(), showToast, gridRef, getSelectedBookingsRef: { current: () => [] } };
  return { hook: renderHook((p) => useCalendarDnd(p), { initialProps: props }), holdBooking, showToast };
};
// drag the card from its start to `hour` (grid: 72 px per hour from 9:00) in column colId, by finger or mouse
const drag = (hook, booking, hour, colId, { finger = false } = {}) => {
  const y0 = (Number(booking.startTime.slice(0, 2)) - 9 + Number(booking.startTime.slice(3, 5)) / 60) * 72; const y1 = (hour - 9) * 72;
  const activatorEvent = finger
    ? { clientY: y0, type: 'touchstart', touches: [{ identifier: 7, clientY: y0 }], target: { closest: () => ({}) } }
    : { clientY: y0, type: 'pointerdown' };
  const active = { id: 'b1__unassigned__c1', data: { current: { booking, type: 'booking' } } };
  act(() => hook.result.current.handleDragStart({ active, activatorEvent }));
  act(() => { const ev = new Event(finger ? 'touchmove' : 'pointermove'); if (finger) ev.touches = [{ identifier: 7, clientX: 0, clientY: y1 }]; else ev.clientY = y1; document.dispatchEvent(ev); });
  act(() => hook.result.current.handleDragEnd({ active, activatorEvent, delta: { x: 0, y: y1 - y0 || 8 }, over: { data: { current: { day: '2026-12-12', colId, openHour: 9 } } } }));
};

describe('combo step drag (ZNLY-791)', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('a finger hold on a combo card does not enter pick mode, and its drag still stages the step', () => {
    const { hook } = setup();
    drag(hook, card(), 11, 'tA', { finger: true });
    expect(hook.result.current.picked).toBe(null);
    const p = hook.result.current.pendingReassign;
    expect(p).toMatchObject({ isComboLine: true, comboItemId: 'i1', targetColId: 'tA', sourceColId: 'unassigned', newStartTime: '11:00', timeOnly: false });
    expect(p.draft).toBeUndefined();
  });

  it('a mouse drop in another column stages the step; the held card changes that step only (sibling and booking row untouched)', () => {
    const { hook, holdBooking } = setup();
    drag(hook, card(), 11, 'tA');
    const patch = holdBooking.mock.calls[0][1];
    expect(holdBooking.mock.calls[0][0]).toBe('b1');
    const out = applyHolds(data([rawCombo()]), new Map([[1, { bookingId: 'b1', patch }]])).bookings[0];
    expect(out.booking_combo_items[1]).toMatchObject({ therapist_id: 'tA', start_time: '11:00', end_time: '11:30' });
    expect(out.booking_combo_items[0]).toEqual(rawCombo().booking_combo_items[0]);
    expect([out.start_time, out.end_time, out.therapist_id]).toEqual(['09:00', '10:00', null]);
  });

  it('a drop in the same column is a time-only move', () => {
    const { hook } = setup();
    drag(hook, card(), 12, 'unassigned');
    expect(hook.result.current.pendingReassign).toMatchObject({ isComboLine: true, timeOnly: true, newStartTime: '12:00' });
  });

  it('Confirm saves it with assignComboLine (staff + start), and a time-only move sends no staff', async () => {
    const { hook } = setup();
    drag(hook, card(), 11, 'tA');
    await act(async () => { await hook.result.current.handleConfirmReassign(); });
    expect(assignComboLine).toHaveBeenLastCalledWith({ itemId: 'i1', startTime: '11:00', overrideReason: undefined, therapistId: 'tA' });
    drag(hook, card(), 12, 'unassigned');
    await act(async () => { await hook.result.current.handleConfirmReassign(); });
    expect(assignComboLine).toHaveBeenLastCalledWith({ itemId: 'i1', startTime: '12:00', overrideReason: undefined });
  });

  it('dropping on another day is refused with a message and stages nothing', () => {
    const { hook, showToast } = setup();
    const b = card();
    const active = { id: 'x', data: { current: { booking: b, type: 'booking' } } };
    const activatorEvent = { clientY: 36, type: 'pointerdown' };
    act(() => hook.result.current.handleDragStart({ active, activatorEvent }));
    act(() => hook.result.current.handleDragEnd({ active, activatorEvent, delta: { x: 0, y: 40 }, over: { data: { current: { day: '2026-12-13', colId: 'tA', openHour: 9 } } } }));
    expect(hook.result.current.pendingReassign).toBe(null);
    expect(showToast).toHaveBeenCalled();
  });
});
