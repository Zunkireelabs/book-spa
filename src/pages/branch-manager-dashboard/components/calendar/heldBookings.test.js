// ZNLY-546: the dropped / resized card is kept until the save is confirmed, and returns on a refusal or failure.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { applyHolds, createHoldStore, movePatch, reassignPatch, resizePatch } from './heldBookings';

const data = () => ({
  rooms: [],
  bookings: [
    { id: 'a', date: '2026-12-08', start_time: '14:00', end_time: '14:30', therapist_id: 't1', room_id: 'r1' },
    { id: 's', date: '2026-12-08', start_time: '10:00', end_time: '11:00', booking_therapists: [
      { therapist_id: 't1', start_time: '10:00', end_time: '11:00' }, { therapist_id: 't2', start_time: '10:15', end_time: '11:00' }] },
  ],
});
const find = (d, id) => d.bookings.find((b) => b.id === id);

afterEach(() => vi.useRealTimers());

describe('held bookings: the patches', () => {
  it('move: new day, time and column; a shared booking moves every person, keeping their offsets', () => {
    expect(movePatch({ date: '2026-12-09', start: '15:00', end: '15:30', therapistId: 't9' })(find(data(), 'a')))
      .toMatchObject({ date: '2026-12-09', start_time: '15:00', end_time: '15:30', therapist_id: 't9', room_id: 'r1' });
    const s = movePatch({ date: '2026-12-08', start: '12:00', end: '13:00' })(find(data(), 's'));
    expect(s.booking_therapists.map((bt) => [bt.start_time, bt.end_time])).toEqual([['12:00', '13:00'], ['12:15', '13:00']]);
  });
  it('reassign: swap one person; onto someone already on it = that column only', () => {
    expect(reassignPatch({ from: 't1', to: 't3' })(find(data(), 's')).booking_therapists.map((bt) => bt.therapist_id)).toEqual(['t3', 't2']);
    expect(reassignPatch({ from: 't1', to: 't2' })(find(data(), 's')).booking_therapists.map((bt) => bt.therapist_id)).toEqual(['t2']);
  });
  it('resize: the whole shared booking, or one person only', () => {
    const all = resizePatch({ start: '10:00', end: '11:30' })(find(data(), 's'));
    expect([all.end_time, ...all.booking_therapists.map((bt) => bt.end_time)]).toEqual(['11:30', '11:30', '11:30']);
    const one = resizePatch({ start: '10:15', end: '11:45', therapistId: 't2' })(find(data(), 's'));
    expect([one.end_time, ...one.booking_therapists.map((bt) => bt.end_time)]).toEqual(['11:00', '11:00', '11:45']);
  });
});

describe('held bookings: the store', () => {
  it('drop -> shown at the new place; a refresh with old data underneath does not undo it; refused -> back at once', () => {
    const store = createHoldStore(() => {});
    const release = store.hold('a', movePatch({ date: '2026-12-08', start: '15:00', end: '15:30' }));
    expect(find(applyHolds(data(), store.holds), 'a').start_time).toBe('15:00');
    store.settle(Date.now() + 1000);                                       // a refresh lands mid-save: the hold is still drawn
    expect(find(applyHolds(data(), store.holds), 'a').start_time).toBe('15:00');
    release(false);                                                        // refused / failed / cancelled
    expect(find(applyHolds(data(), store.holds), 'a').start_time).toBe('14:00');
  });

  it('saved -> kept until a refresh that STARTED after the save lands (an older refresh landing late cannot snap it back)', () => {
    vi.useFakeTimers(); vi.setSystemTime(1000);
    const store = createHoldStore(() => {});
    const release = store.hold('a', movePatch({ date: '2026-12-08', start: '15:00', end: '15:30' }));
    const olderRefreshStartedAt = Date.now();
    vi.setSystemTime(2000); release(true);
    store.settle(olderRefreshStartedAt);                                   // started before the save answered: its data may be old
    expect(find(applyHolds(data(), store.holds), 'a').start_time).toBe('15:00');
    vi.setSystemTime(3000); store.settle(Date.now());                      // a refresh started after the save: the server has it now
    expect(store.holds.size).toBe(0);
  });

  it('no holds -> the same object (no extra render work)', () => {
    const d = data();
    expect(applyHolds(d, createHoldStore(() => {}).holds)).toBe(d);
  });
});

describe('held bookings: made longer by its end (ZNLY-407 drag)', () => {
  it('every end moves by the same minutes', async () => {
    const { extendPatch } = await import('./heldBookings');
    const s = extendPatch({ deltaMinutes: 30 })(find(data(), 's'));
    expect([s.end_time, ...s.booking_therapists.map((bt) => bt.end_time)]).toEqual(['11:30', '11:30', '11:30']);
    expect(extendPatch({ deltaMinutes: -15 })(find(data(), 'a')).end_time).toBe('14:15');
  });
});

describe('shared move held card (ZNLY-666 R6b: people AND time)', () => {
  it('reassign then move: the new person and the new time, every row shifted by the same minutes', () => {
    const b = { date: '2026-12-13', start_time: '12:00:00', end_time: '13:00:00', booking_therapists: [{ therapist_id: 'a', start_time: '12:00:00', end_time: '13:00:00' }, { therapist_id: 'b', start_time: '12:15:00', end_time: '12:45:00' }] };
    const out = movePatch({ date: '2026-12-13', start: '14:00', end: '15:00' })(reassignPatch({ from: 'a', to: 'c' })(b));
    expect(out.start_time).toBe('14:00');
    expect(out.booking_therapists.map((x) => x.therapist_id)).toEqual(['c', 'b']);
    expect(out.booking_therapists[1].start_time.slice(0, 5)).toBe('14:15');
  });
});
