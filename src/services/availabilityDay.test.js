import { describe, it, expect } from 'vitest';
import { buildAvailabilityDay } from './availabilityDay';

// The pre-ZNLY-492 mapping, verbatim, fed the old embed shape (booking:bookings!inner).
const oldMap = ({ shifts, therapists, mine, companions }) => {
  const toMin = (t) => { const [h, m] = String(t || '0:0').split(':'); return Number(h) * 60 + Number(m || 0); };
  const shiftBy = new Map(shifts.map((r) => [r.therapist_id, r]));
  const seen = new Set(); const bookingsBy = new Map();
  const add = (tid, id, number, start, end) => {
    const key = `${id}:${tid}`; if (seen.has(key)) return; seen.add(key);
    if (!bookingsBy.has(tid)) bookingsBy.set(tid, []);
    bookingsBy.get(tid).push({ id, number, startMin: toMin(start), endMin: toMin(end) });
  };
  mine.forEach((b) => add(b.therapist_id, b.id, b.booking_number, b.start_time, b.end_time));
  companions.forEach((r) => add(r.therapist_id, r.booking_id, r.booking?.booking_number, r.start_time || r.booking?.start_time, r.end_time || r.booking?.end_time));
  return { therapists: therapists.map((t) => ({ id: t.id, name: t.name, shiftDay: shiftBy.get(t.id) || null, bookings: bookingsBy.get(t.id) || [] })) };
};

describe('buildAvailabilityDay', () => {
  const therapists = [{ id: 't1', name: 'A' }, { id: 't2', name: 'B' }, { id: 't3', name: 'C' }];
  const shifts = [{ therapist_id: 't1', start: '09:00' }];
  const dayBookings = [
    { id: 'b1', booking_number: 'BK1', therapist_id: 't1', start_time: '10:00:00', end_time: '11:00:00' },
    { id: 'b2', booking_number: 'BK2', therapist_id: null, start_time: '12:00', end_time: '13:30' },
    { id: 'b3', booking_number: 'BK3', therapist_id: 't2', start_time: '14:00', end_time: '15:00' },
  ];
  const comp = [
    { booking_id: 'b1', therapist_id: 't1', start_time: null, end_time: null }, // duplicate of own: deduped
    { booking_id: 'b1', therapist_id: 't2', start_time: '10:15', end_time: null },
    { booking_id: 'b2', therapist_id: 't3', start_time: null, end_time: null }, // booking with no own therapist
  ];

  it('matches the old embed mapping', () => {
    const byId = new Map(dayBookings.map((b) => [b.id, b]));
    const oldComp = comp.map((r) => ({ ...r, booking: byId.get(r.booking_id) }));
    const expected = oldMap({ shifts, therapists, mine: dayBookings.filter((b) => b.therapist_id), companions: oldComp });
    expect(buildAvailabilityDay({ shifts, therapists, dayBookings, companions: comp })).toEqual(expected);
  });

  it('ignores companion rows for bookings outside the day set', () => {
    const r = buildAvailabilityDay({ shifts, therapists, dayBookings, companions: [{ booking_id: 'zz', therapist_id: 't3', start_time: '1:00', end_time: '2:00' }] });
    expect(r.therapists[2].bookings).toEqual([]);
  });
});
