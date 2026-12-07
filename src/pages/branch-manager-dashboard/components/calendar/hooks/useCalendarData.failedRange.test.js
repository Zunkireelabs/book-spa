// @vitest-environment jsdom
// ZNLY-551: a failed load of another day never leaves the old day's bookings on screen as the new day's; a failed reload of the SAME day
// keeps its rows with the error. Retry recovers.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

const m = vi.hoisted(() => ({ screen: vi.fn(), book: vi.fn() }));
const TIMEOUT = { code: '57014', message: 'canceling statement due to statement timeout' };
vi.mock('../../../../../services/api', () => ({
  getCalendarScreenRaw: m.screen,
  getCalendarBookings: m.book,
  fetchBlocksForRange: async () => ({ data: [{ id: 'blk' }], error: null }),
  fetchTransferOccurrences: async () => ({ data: [], error: null }),
  fetchAttendance: async () => ({ data: [{ therapistId: 't1', status: 'Leave' }], error: null }),
  isTransferFeatureMissing: () => false,
  LEAVE_LIKE_ATTENDANCE_STATUSES: ['Leave'],
  updateTherapistOrder: vi.fn(), updateRoomOrder: vi.fn(), invalidateBookingDayCounts: vi.fn(),
}));

import { useCalendarData } from './useCalendarData';

const dayData = (date) => ({
  data: { branchHours: { openTime: '09:00:00', closeTime: '21:00:00' }, therapists: [{ id: 't1', name: 'Asha' }], rooms: [{ id: 'r1' }],
    bookings: [{ id: `bk-${date}`, date }], checkedOutByTherapistAndDate: { [`t1|${date}`]: true } },
  error: null,
});
const ok = () => m.screen.mockImplementation(async (_b, start) => ({ data: { shifts: [], start }, error: null }));
const fail = () => m.screen.mockResolvedValue({ data: null, error: TIMEOUT });

beforeEach(() => {
  m.screen.mockReset(); m.book.mockReset();
  m.book.mockImplementation(async (_b, start) => dayData(start));
});

describe('calendar: a failed load (ZNLY-551)', () => {
  it('a failed move to another day shows that day empty + the error, never the old day\'s bookings; Retry recovers', async () => {
    ok();
    const { result, rerender } = renderHook((p) => useCalendarData(p), { initialProps: { branchId: 'b1', currentDate: '2026-12-07', viewMode: 'day' } });
    await waitFor(() => expect(result.current.calendarData?.bookings?.[0]?.id).toBe('bk-2026-12-07'));
    expect(result.current.attendanceMap).toEqual({ t1: 'Leave' });

    fail();
    rerender({ branchId: 'b1', currentDate: '2026-12-08', viewMode: 'day' });
    await waitFor(() => expect(result.current.error).toBe('The server took too long to answer. Please try again.'));
    expect(result.current.calendarData.bookings).toEqual([]);
    expect(result.current.calendarData.blockOccurrences).toEqual([]);
    expect(result.current.calendarData.checkedOutByTherapistAndDate).toEqual({});
    expect(result.current.attendanceMap).toEqual({});
    expect(result.current.calendarData.therapists).toHaveLength(1); // the columns stay, so the grid of the new day still draws

    ok();
    await act(async () => { result.current.refreshCalendar(); });
    await waitFor(() => expect(result.current.calendarData.bookings[0]?.id).toBe('bk-2026-12-08'));
    expect(result.current.error).toBeNull();
  });

  it('a failed reload of the SAME day keeps its bookings, with the error', async () => {
    ok();
    const { result } = renderHook(() => useCalendarData({ branchId: 'b1', currentDate: '2026-12-07', viewMode: 'day' }));
    await waitFor(() => expect(result.current.calendarData?.bookings?.[0]?.id).toBe('bk-2026-12-07'));

    fail();
    await act(async () => { result.current.refreshCalendar(); });
    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(result.current.calendarData.bookings[0].id).toBe('bk-2026-12-07');
    expect(result.current.attendanceMap).toEqual({ t1: 'Leave' });
  });
});
