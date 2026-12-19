// @vitest-environment jsdom
// A booking chip dropped on another day (Month / Week / 4-Day lists): same time and staff, new date, the usual confirm follows.
import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';

vi.mock('../../../../../services/api', () => ({ updateBlock: vi.fn(), rescheduleBooking: vi.fn(), assignTherapist: vi.fn(), updateTherapistTime: vi.fn(), SEEN_COLUMNS: ['date'] }));
vi.mock('../CalendarGrid', () => ({ HOUR_HEIGHT: 72 }));
vi.mock('../refreshLight', () => ({ refreshLight: vi.fn() }));
vi.mock('../../../../../contexts/AvailabilityOverrideContext', () => ({ useAvailabilityGuard: () => ({ guard: (run) => run(undefined) }) }));

import { useCalendarDnd } from './useCalendarDnd';

const booking = { id: 'b1', bookingId: 'b1', date: '2026-12-12', startTime: '09:00:00', endTime: '09:45:00', therapistId: 'tA', status: 'Confirmed' };
const data = { therapists: [{ id: 'tA', name: 'Asha' }], rooms: [], bookings: [], blockOccurrences: [], transferOccurrences: [] };
const setup = () => {
  const showToast = vi.fn();
  const hook = renderHook((p) => useCalendarDnd(p), { initialProps: { calendarData: data, rawCalendarData: data, setCalendarData: vi.fn(), holdBooking: vi.fn(), columnMode: 'therapist', refreshCalendar: vi.fn(), showToast, gridRef: { current: null }, getSelectedBookingsRef: { current: () => [] } } });
  return { hook, showToast };
};
const dropOn = (hook, b, day) => act(() => hook.result.current.handleDragEnd({ active: { id: 'b1', data: { current: { booking: b, type: 'booking' } } }, activatorEvent: { type: 'pointerdown' }, delta: { x: 90, y: 0 }, over: { data: { current: { type: 'day-cell', day } } } }));

describe('drop on a day', () => {
  it('stages a time-only move to the new date, keeping time and staff', () => {
    const { hook } = setup();
    dropOn(hook, booking, '2026-12-14');
    const p = hook.result.current.pendingReassign;
    expect(p).toMatchObject({ bookingId: 'b1', newDate: '2026-12-14', newStartTime: '09:00', newEndTime: '09:45', durationMinutes: 45, targetColId: 'tA', sourceColId: 'tA', timeOnly: true });
  });
  it('the same day stages nothing; a shared booking says why', () => {
    const { hook, showToast } = setup();
    dropOn(hook, booking, '2026-12-12');
    expect(hook.result.current.pendingReassign).toBeNull();
    dropOn(hook, { ...booking, isShared: true }, '2026-12-14');
    expect(hook.result.current.pendingReassign).toBeNull();
    expect(showToast).toHaveBeenCalled();
  });
});
