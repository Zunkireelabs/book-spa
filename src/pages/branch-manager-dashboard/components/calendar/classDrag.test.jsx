// @vitest-environment jsdom
// Dragging a class: the drop only reports where it landed; nothing is written until "Move", and no booking function is ever called.
import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, renderHook, act, cleanup, fireEvent, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({
  updateBlock: vi.fn(), rescheduleBooking: vi.fn(), assignTherapist: vi.fn(), assignComboLine: vi.fn(), SEEN_COLUMNS: [],
  changeClass: vi.fn(async () => ({ data: { success: true }, error: null })),
  changeClassWeekly: vi.fn(async () => ({ data: { success: false, clashes: [{ date: '2030-01-15', reason: 'Studio is taken' }], total: 8 }, error: null })),
  fetchRooms: vi.fn(async () => ({ data: [], error: null })),
  fetchTherapists: vi.fn(async () => ({ data: [], error: null })),
  fetchActiveCategories: vi.fn(async () => ({ data: [], error: null })),
}));
vi.mock('../../../../services/api', () => api);
vi.mock('./CalendarGrid', () => ({ HOUR_HEIGHT: 72 }));
vi.mock('../../../../contexts/AvailabilityOverrideContext', () => ({ useAvailabilityGuard: () => ({ guard: (run) => run(undefined) }) }));
vi.mock('../../../../hooks/useIndustry', () => ({ useIndustry: () => ({ staffLabel: 'Instructor', locationLabel: 'Studio' }) }));

import { useCalendarDnd } from './hooks/useCalendarDnd';
import EditClassPanel from './EditClassPanel';

beforeAll(() => { window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })); });
beforeEach(() => { vi.clearAllMocks(); });
afterEach(cleanup);

const cls = { id: 'c1', schedule_id: 's1', weekday: 1, slot_date: '2030-01-07', date: '2030-01-07', start_time: '09:00:00', end_time: '10:00:00', minutes: 60, name: 'Mat Pilates', therapist_id: 't1', therapist_name: 'Asha', room_id: 'r1', room_name: 'Studio A', spots: 12, booked: 0, status: 'open' };
const writes = () => [api.changeClass, api.changeClassWeekly, api.rescheduleBooking, api.assignTherapist, api.updateBlock].reduce((n, f) => n + f.mock.calls.length, 0);

it('a class drop reports the slot and writes nothing', () => {
  const onClassDrop = vi.fn();
  const gridRef = { current: { getBoundingClientRect: () => ({ top: 0 }), dataset: { hourHeight: '72', openHour: '9' } } };
  const { result } = renderHook(() => useCalendarDnd({ calendarData: null, rawCalendarData: null, setCalendarData: vi.fn(), holdBooking: vi.fn(), columnMode: 'therapist', refreshCalendar: vi.fn(), showToast: vi.fn(), gridRef, onClassDrop }));
  const active = { id: 'class-c1', data: { current: { type: 'class', cls, drawnColId: 't1' } } };
  act(() => result.current.handleDragStart({ active, activatorEvent: { type: 'pointerdown', clientY: 0 } }));
  act(() => { document.dispatchEvent(Object.assign(new Event('pointermove'), { clientY: 144, pointerType: 'mouse' })); });
  act(() => result.current.handleDragEnd({ active, activatorEvent: { type: 'pointerdown' }, delta: { x: 0, y: 144 }, over: { data: { current: { day: '2030-01-07', colId: 't1', openHour: 9 } } } }));
  expect(onClassDrop).toHaveBeenCalledWith(cls, 't1', { day: '2030-01-07', colId: 't1', hour: 11, minute: 0 });
  expect(result.current.pendingReassign).toBe(null);
  expect(writes()).toBe(0);
});

it('the confirm panel writes only on "Move", with the full values for one date', async () => {
  const onSaved = vi.fn();
  const { getByText } = render(<EditClassPanel cls={cls} change={{ date: '2030-01-07', start: '11:00', therapistId: 't1', roomId: 'r1' }} branchId="b1" onClose={() => {}} onSaved={onSaved} />);
  await waitFor(() => expect(api.fetchRooms).toHaveBeenCalled());
  expect(writes()).toBe(0);
  fireEvent.click(getByText('Move'));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(api.changeClass).toHaveBeenCalledWith({ sessionId: 'c1', date: '2030-01-07', start: '11:00', therapistId: 't1', roomId: 'r1', spots: 12 });
});

it('a weekly move sends only what changed, and a clash lists the dates and saves nothing', async () => {
  const onSaved = vi.fn();
  const { getByText } = render(<EditClassPanel cls={cls} change={{ date: '2030-01-07', start: '11:00', therapistId: 't1', roomId: 'r1' }} branchId="b1" onClose={() => {}} onSaved={onSaved} />);
  fireEvent.click(getByText('Every class day'));
  fireEvent.click(getByText('Move'));
  await waitFor(() => expect(getByText('Studio is taken')).toBeTruthy());
  expect(api.changeClassWeekly).toHaveBeenCalledWith({ sessionId: 'c1', allDays: true, weekday: null, start: '11:00', therapistId: null, roomId: null, spots: null, skipClashes: false });
  expect(onSaved).not.toHaveBeenCalled();
});

it('"Every class day" is not offered when the drop changes the day', () => {
  const { queryByText, getByText } = render(<EditClassPanel cls={cls} change={{ date: '2030-01-08', start: '09:00', therapistId: 't1', roomId: 'r1' }} branchId="b1" onClose={() => {}} onSaved={() => {}} />);
  expect(getByText('Every Monday')).toBeTruthy();
  expect(queryByText('Every class day')).toBe(null);
});

// Wed 9 Jan 2030 dragged back to Mon 7: every Monday class can only move forward, so it lands on Mon 14.
it('a backward drag of a weekday shows the date the run really moves to', () => {
  const { getByText } = render(<EditClassPanel cls={{ ...cls, weekday: 3, slot_date: '2030-01-09', date: '2030-01-09' }} change={{ date: '2030-01-07', start: '09:00', therapistId: 't1', roomId: 'r1' }} branchId="b1" onClose={() => {}} onSaved={() => {}} />);
  fireEvent.click(getByText('Every Wednesday'));
  expect(getByText(/^Every Monday, /)).toBeTruthy();
  expect(getByText('Mon 14 Jan')).toBeTruthy();
});

it('a moved date dragged back to its weekday cannot be saved as a weekly move', () => {
  const { getByText } = render(<EditClassPanel cls={{ ...cls, date: '2030-01-08' }} change={{ date: '2030-01-07', start: '09:00', therapistId: 't1', roomId: 'r1' }} branchId="b1" onClose={() => {}} onSaved={() => {}} />);
  fireEvent.click(getByText('Every Monday'));
  expect(getByText(/Use "Only this date"/)).toBeTruthy();
  fireEvent.click(getByText('Move'));
  expect(writes()).toBe(0);
});
