import { describe, it, expect } from 'vitest';
import { attendance, canDragClass, classAddOptions, classDrop, classState, needAttendance, personState, reasonInClock, stillToPay, suggestedCoursePrice, weeklyDates, whyNoAdd } from './classes';
import { groupPeople } from './classPeople';

const now = { today: '2026-12-27', hm: '12:00' };
const cls = (over = {}) => ({ id: 'c1', date: '2026-12-28', start_time: '09:00:00', end_time: '10:00:00', minutes: 60, spots: 12, booked: 0, status: 'open', therapist_id: 't1', room_id: 'r1', ...over });
const rooms = [{ id: 'r1', name: 'Studio A', capacity: 15 }, { id: 'r2', name: 'Studio B', capacity: 8 }];
const slot = (over = {}) => ({ day: '2026-12-28', colId: 't1', hour: 9, minute: 0, ...over });

describe('the Add menu', () => {
  const keys = (over) => classAddOptions({ isFitness: true, role: 'manager', overall: false, ...over })?.map((o) => o.key);
  it('managers and admins add a class or sell a pack; staff only book', () => {
    expect(keys()).toEqual(['booking', 'class', 'pack']);
    expect(keys({ role: 'admin' })).toEqual(['booking', 'class', 'pack']);
    expect(keys({ role: 'staff' })).toEqual(['booking']);
  });
  it('is not there for other businesses, view-only logins and all locations', () => {
    expect([keys({ isFitness: false }), keys({ role: 'admin_viewer' }), keys({ overall: true })]).toEqual([undefined, undefined, undefined]);
  });
});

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

describe('people of a class', () => {
  const p = (id, status = 'Confirmed', over = {}) => ({ booking_id: id, status, added_after_start: false, due: 0, ...over });
  it('counts attendance: late additions are here, cancelled and no-show rows never count, ticks win', () => {
    const people = [p('a'), p('b', 'Confirmed', { added_after_start: true }), p('c', 'Cancelled'), p('d', 'No Show')];
    expect(attendance(people, {})).toEqual({ came: ['b'], noShow: 1 });
    expect(attendance(people, { a: true, b: false })).toEqual({ came: ['a'], noShow: 1 });
  });
  it('only people who hold a spot still have to pay', () => {
    expect(stillToPay([p('a', 'Confirmed', { due: 500 }), p('b', 'Completed', { due: 300 }), p('c', 'No Show', { due: 800 }), p('d', 'Confirmed', { due: null })])).toEqual({ count: 2, total: 800 });
  });
  it('names a late cancellation apart from a no-show', () => {
    expect([p('a', 'No Show', { reason: 'Late cancellation' }), p('b', 'No Show'), p('c', 'Completed'), p('d', 'Cancelled'), p('e')].map(personState)).toEqual(['late', 'noshow', 'came', 'cancelled', null]);
  });
  it('people can be added to a running or ended class until it is closed', () => {
    expect(whyNoAdd(cls({ date: '2026-12-27' }), now)).toBe('');
    expect(whyNoAdd(cls({ booked: 12 }), now)).toBe('This class is full. Cancel someone to free a spot.');
    expect(whyNoAdd(cls({ booked: 12, date: '2026-12-27' }), now)).toBe('This class is full. No one else can be added.');
  });
  it('suggests a course price for the classes left, in whole rupees', () => {
    expect(suggestedCoursePrice({ price: 10000, left: 5, total: 12 })).toBe('4167');
    expect(suggestedCoursePrice({ price: 10000, left: 12, total: 12 })).toBe('10000');
    expect(suggestedCoursePrice({ price: null, left: 5, total: 12 })).toBe('');
  });
  it('asks for attendance only for today\'s ended, open classes', () => {
    const today = { date: '2026-12-27' };
    expect(needAttendance([cls({ ...today, id: 'done' }), cls({ ...today, id: 'later', end_time: '13:00:00' }), cls({ ...today, id: 'closed', status: 'closed' }), cls({ id: 'tomorrow' })], now).map((c) => c.id)).toEqual(['done']);
  });
  it('a person booked on several dates is called once', () => {
    const row = (date, over = {}) => ({ name: 'Asha', phone: '1', email: null, date, start_time: '07:00:00', waiting: false, ...over });
    const list = groupPeople([row('2030-01-07'), row('2030-01-14'), row('2030-01-07', { name: 'Bina', phone: '2' })]);
    expect(list.map((x) => [x.name, x.dates.length])).toEqual([['Asha', 2], ['Bina', 1]]);
  });
});

it('a clash reason from the database is shown in the clock the viewer uses', () => {
  expect(reasonInClock('Asha teaches Mat Pilates 19:00–20:00', false)).toBe('Asha teaches Mat Pilates 7:00–8:00pm');
  expect(reasonInClock('Asha teaches Mat Pilates 19:00–20:00', true)).toBe('Asha teaches Mat Pilates 19:00–20:00');
  expect(reasonInClock('Studio A is taken', false)).toBe('Studio A is taken');
});
