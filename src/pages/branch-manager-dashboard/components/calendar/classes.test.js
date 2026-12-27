import { describe, it, expect } from 'vitest';
import { canDragClass, classDrop, classState, weeklyDates } from './classes';

const now = { today: '2026-12-27', hm: '12:00' };
const cls = (over = {}) => ({ id: 'c1', date: '2026-12-28', start_time: '09:00:00', end_time: '10:00:00', minutes: 60, spots: 12, booked: 0, status: 'open', therapist_id: 't1', room_id: 'r1', ...over });
const rooms = [{ id: 'r1', name: 'Studio A', capacity: 15 }, { id: 'r2', name: 'Studio B', capacity: 8 }];
const slot = (over = {}) => ({ day: '2026-12-28', colId: 't1', hour: 9, minute: 0, ...over });

describe('class drag rules', () => {
  it('only a manager or admin drags an open class that has not started', () => {
    expect(canDragClass(cls(), 'manager', now)).toBe(true);
    expect(canDragClass(cls(), 'admin', now)).toBe(true);
    for (const role of ['staff', 'admin_viewer', undefined]) expect(canDragClass(cls(), role, now)).toBe(false);
    expect(canDragClass(cls({ date: '2026-12-27' }), 'admin', now)).toBe(false);
    expect(canDragClass(cls({ status: 'closed' }), 'admin', now)).toBe(false);
    expect(canDragClass(cls({ status: 'cancelled' }), 'admin', now)).toBe(false);
  });
  it('a drop back in place changes nothing; a new time or column is a change to confirm', () => {
    expect(classDrop(cls(), 't1', slot(), 'therapist', rooms, now)).toBe(null);
    expect(classDrop(cls(), 't1', slot({ colId: 't2', minute: 30 }), 'therapist', rooms, now)).toEqual({ change: { date: '2026-12-28', start: '09:30', therapistId: 't2', roomId: 'r1' } });
    // a day column (4-day / week) keeps the instructor and studio
    expect(classDrop(cls(), 'all', slot({ day: '2026-12-29', colId: 'all' }), 'therapist', rooms, now).change).toMatchObject({ date: '2026-12-29', therapistId: 't1', roomId: 'r1' });
  });
  it('refuses a past time, a studio too small for the spots, and the Unassigned column', () => {
    expect(classDrop(cls(), 't1', slot({ day: '2026-12-27', hour: 11 }), 'therapist', rooms, now).error).toBe('That time has passed.');
    expect(classDrop(cls(), 'r1', slot({ colId: 'r2' }), 'room', rooms, now).error).toBe('Studio B holds 8, and this class has 12 spots.');
    expect(classDrop(cls(), 't1', slot({ colId: 'unassigned' }), 'therapist', rooms, now).error).toBe('A class needs an instructor.');
  });
});

describe('class state and weekly dates', () => {
  it('names the state', () => {
    expect(classState(cls(), now).key).toBe('open');
    expect(classState(cls({ booked: 12 }), now).label).toBe('Full');
    expect(classState(cls({ date: '2026-12-27', start_time: '11:30', end_time: '12:30' }), now).key).toBe('now');
    expect(classState(cls({ date: '2026-12-27' }), now).label).toBe('Take attendance');
    expect(classState(cls({ status: 'closed' }), now).key).toBe('closed');
  });
  it('a class today whose time has passed starts on the next date; a count runs across all chosen days', () => {
    // 27 Dec 2026 is a Sunday
    expect(weeklyDates({ weekdays: [0], startsOn: '2026-12-27', start: '09:00', count: 2 }, now)).toEqual(['2027-01-03', '2027-01-10']);
    expect(weeklyDates({ weekdays: [1, 3], startsOn: '2026-12-27', start: '09:00', count: 3 }, now)).toEqual(['2026-12-28', '2026-12-30', '2027-01-04']);
  });
});
