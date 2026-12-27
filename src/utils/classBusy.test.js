import { describe, it, expect } from 'vitest';
import { withClassBusy } from './classBusy';
import { roomStates } from './roomPick';
import { staffDayRanges } from './staffFit';

const cls = (over = {}) => ({ id: 'c1', name: 'Mat Pilates', date: '2026-12-27', start_time: '20:00:00', end_time: '21:00:00', status: 'open', therapist_id: 'bimal', room_id: 'b', ...over });
const rooms = [{ id: 'a', capacity: 3 }, { id: 'b', capacity: 12 }];
const states = (classes, startTime) => Object.fromEntries(roomStates({ rooms, bookings: withClassBusy([], classes), date: '2026-12-27', startTime, durationMin: 60 }).map((s) => [s.room.id, s]));

describe('a class in the free / busy lists', () => {
  it('takes its whole studio, however many places the studio has, until it ends', () => {
    const st = states([cls()], '20:15');
    expect(st.b).toMatchObject({ state: 'full', remaining: 0, freeFrom: '21:00' });
    expect(st.a.state).toBe('free');
    expect(states([cls()], '21:00').b.state).toBe('free');
  });
  it('makes its instructor busy, named by the class', () => {
    expect(staffDayRanges(withClassBusy([], [cls()]), { date: '2026-12-27' })).toEqual({ bimal: [{ start: 1200, end: 1260, customer: 'Mat Pilates', service: '' }] });
  });
  it('a closed class still held its time, a cancelled one did not', () => {
    expect(states([cls({ status: 'closed' })], '20:15').b.state).toBe('full');
    expect(states([cls({ status: 'cancelled' })], '20:15').b.state).toBe('free');
  });
  it('without classes (every other business) the bookings come back untouched', () => {
    const bookings = [{ id: 'x' }];
    expect(withClassBusy(bookings, undefined)).toBe(bookings);
  });
});
