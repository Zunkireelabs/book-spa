import { describe, it, expect } from 'vitest';
import { applySeen, SEEN_COLUMNS, BOOKING_CHANGED } from './api';

// C16: every value the user saw becomes a condition of the write itself.
const fakeQuery = () => { const calls = []; const q = { eq: (c, v) => { calls.push(['eq', c, v]); return q; }, is: (c, v) => { calls.push(['is', c, v]); return q; }, calls }; return q; };

describe('applySeen (the write carries what the user saw)', () => {
  it('adds one condition per seen column; null matches null', () => {
    const q = applySeen(fakeQuery(), { date: '2026-12-12', start_time: '09:00:00', end_time: '09:45:00', therapist_id: null, room_id: 'r1', status: 'Confirmed', payment_status: 'unpaid' });
    expect(q.calls).toEqual([
      ['eq', 'date', '2026-12-12'], ['eq', 'start_time', '09:00:00'], ['eq', 'end_time', '09:45:00'],
      ['is', 'therapist_id', null], ['eq', 'room_id', 'r1'], ['eq', 'status', 'Confirmed'], ['eq', 'payment_status', 'unpaid'],
    ]);
  });
  it('a colleague\'s cancel or payment is a condition too (status, payment_status)', () => { expect(SEEN_COLUMNS).toEqual(expect.arrayContaining(['status', 'payment_status'])); });
  it('adds nothing without a seen row (every other caller is unchanged)', () => { const q = fakeQuery(); expect(applySeen(q, undefined).calls).toEqual([]); });
  it('the refusal reads the same on every path', () => { expect(BOOKING_CHANGED.message).toBe('This booking just changed. Move it again.'); });
});
