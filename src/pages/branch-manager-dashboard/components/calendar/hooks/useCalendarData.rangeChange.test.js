// @vitest-environment jsdom
// ZNLY-553: while ANOTHER range loads, the old range's bookings never show under the new dates; a same-range refresh keeps its rows;
// an older response arriving after a newer range change never shows.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

const m = vi.hoisted(() => ({ screen: vi.fn(), book: vi.fn() }));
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
    bookings: [{ id: `bk-${date}`, date }], checkedOutByTherapistAndDate: {} },
  error: null,
});
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const pending = {}; // start date -> deferred screen read, for the dates a test holds open
const day = (d) => ({ branchId: 'b1', currentDate: d, viewMode: 'day' });
const firstId = (result) => result.current.calendarData?.bookings?.[0]?.id;

beforeEach(() => {
  m.screen.mockReset(); m.book.mockReset();
  for (const k of Object.keys(pending)) delete pending[k];
  m.screen.mockImplementation((_b, start) => (pending[start] ? pending[start].promise : Promise.resolve({ data: { shifts: [] }, error: null })));
  m.book.mockImplementation(async (_b, start) => dayData(start));
});

describe('calendar: changing range (ZNLY-553)', () => {
  it('while another day loads, no booking of the old day shows; the columns stay', async () => {
    const { result, rerender } = renderHook((p) => useCalendarData(p), { initialProps: day('2026-12-07') });
    await waitFor(() => expect(firstId(result)).toBe('bk-2026-12-07'));

    pending['2026-12-08'] = deferred();
    rerender(day('2026-12-08'));
    await waitFor(() => expect(result.current.rangeLoading).toBe(true));
    expect(result.current.calendarData.bookings).toEqual([]);
    expect(result.current.calendarData.blockOccurrences).toEqual([]);
    expect(result.current.attendanceMap).toEqual({});
    expect(result.current.calendarData.therapists).toHaveLength(1);

    await act(async () => { pending['2026-12-08'].resolve({ data: { shifts: [] }, error: null }); });
    await waitFor(() => expect(firstId(result)).toBe('bk-2026-12-08'));
    expect(result.current.rangeLoading).toBe(false);
  });

  it('a same-day refresh keeps the rows and never sets rangeLoading', async () => {
    const { result } = renderHook(() => useCalendarData(day('2026-12-07')));
    await waitFor(() => expect(firstId(result)).toBe('bk-2026-12-07'));

    pending['2026-12-07'] = deferred();
    act(() => { result.current.refreshCalendar(); });
    expect(firstId(result)).toBe('bk-2026-12-07');
    expect(result.current.rangeLoading).toBe(false);
    await act(async () => { pending['2026-12-07'].resolve({ data: { shifts: [] }, error: null }); });
    expect(firstId(result)).toBe('bk-2026-12-07');
  });

  it('an older day answering after a newer day change never shows', async () => {
    const { result, rerender } = renderHook((p) => useCalendarData(p), { initialProps: day('2026-12-07') });
    await waitFor(() => expect(firstId(result)).toBe('bk-2026-12-07'));

    pending['2026-12-08'] = deferred();
    rerender(day('2026-12-08'));
    rerender(day('2026-12-09'));
    await waitFor(() => expect(firstId(result)).toBe('bk-2026-12-09'));
    await act(async () => { pending['2026-12-08'].resolve({ data: { shifts: [] }, error: null }); });
    expect(firstId(result)).toBe('bk-2026-12-09');
    expect(result.current.rangeLoading).toBe(false);
  });
});
