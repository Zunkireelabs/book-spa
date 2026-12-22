// ZNLY-546: the dropped / resized card is kept until the save is confirmed, and returns on a refusal or failure.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { comboLinePatch, applyHolds, createHoldStore, movePatch, reassignPatch, resizePatch, heldPatchFor, swapSlice, spansBooking, slotMainPerson } from './heldBookings';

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

describe('heldPatchFor (ZNLY-708: a held swap never moves anyone\'s time)', () => {
  const shared = () => ({ date: '2026-12-13', start_time: '13:00', end_time: '15:00', therapist_id: 'a', booking_therapists: [{ therapist_id: 'a', start_time: '13:00', end_time: '15:00' }, { therapist_id: 'b', start_time: '14:00', end_time: '15:00' }] });
  const rows = (o) => o.booking_therapists.map((x) => [x.therapist_id, x.start_time, x.end_time]);
  const pending = (card, from, to) => { const [s, e] = swapSlice(card); return { isSharedReassign: true, newDate: '2026-12-13', newStartTime: s, newEndTime: e, sourceColId: from, targetColId: to, type: 'therapist' }; };

  it('second person B -> C: A stays 13-15, C takes B\'s 14-15, booking stays 13-15', () => {
    const out = heldPatchFor(pending({ _isMainCard: false, startTime: '14:00:00', endTime: '15:00:00' }, 'b', 'c'))(shared());
    expect(rows(out)).toEqual([['a', '13:00', '15:00'], ['c', '14:00', '15:00']]);
    expect([out.start_time, out.end_time]).toEqual(['13:00', '15:00']);
  });
  it('main person A -> C: C takes the booking time, B stays 14-15', () => {
    const out = heldPatchFor(pending({ _isMainCard: true, _bookingStartTime: '13:00:00', _bookingEndTime: '15:00:00', startTime: '13:00:00', endTime: '15:00:00' }, 'a', 'c'))(shared());
    expect(rows(out)).toEqual([['c', '13:00', '15:00'], ['b', '14:00', '15:00']]);
    expect([out.start_time, out.end_time]).toEqual(['13:00', '15:00']);
  });
  it('non-shared move is unchanged: new time and column', () => {
    const b = { date: '2026-12-13', start_time: '10:00', end_time: '11:00', therapist_id: 'a' };
    const out = heldPatchFor({ newDate: '2026-12-14', newStartTime: '12:00', newEndTime: '13:00', targetColId: 'c', type: 'therapist' })(b);
    expect(out).toMatchObject({ date: '2026-12-14', start_time: '12:00', end_time: '13:00', therapist_id: 'c' });
    expect(heldPatchFor({ newDate: '2026-12-13', newStartTime: '12:00', newEndTime: '13:00', timeOnly: true, type: 'therapist', targetColId: 'a' })(b).therapist_id).toBe('a');
  });
});

describe('ZNLY-707: who gets the end grip', () => {
  const sh = (over) => ({ isShared: true, startTime: '13:00:00', endTime: '15:00:00', _bookingStartTime: '13:00:00', _bookingEndTime: '15:00:00', ...over });
  it('a single-person card has it', () => expect(spansBooking({ startTime: '09:00', endTime: '09:45' })).toBe(true));
  it('a shared card whose own slice is the booking time has it', () => expect(spansBooking(sh({ startTime: '13:00', endTime: '15:00:00' }))).toBe(true));
  it('a staggered shared main card does not', () => expect(spansBooking(sh({ _isMainCard: true, endTime: '14:00:00' }))).toBe(false));
  it('a staggered shared non-main card does not', () => expect(spansBooking(sh({ startTime: '14:00:00' }))).toBe(false));
});

// ZNLY-726: a room column never chooses the people.
describe('slotMainPerson', () => {
  // real shape of a calendar booking (transformBooking): the main person is `therapist`; `therapists` lists the extras too, not main-first
  const resched = { isReschedule: true, booking: { therapist: { id: 'tA' }, therapists: [{ id: 'tB' }, { id: 'tA' }] } };
  it('reschedule from a room column keeps the booking\'s main person', () => {
    expect(slotMainPerson({ colType: 'room', colId: 'r1' }, resched)).toBe('tA');
  });
  it('a therapist column still chooses the main person', () => {
    expect(slotMainPerson({ colType: 'therapist', colId: 'tB' }, resched)).toBe('tB');
  });
  it('a rebook from a room column has no person; a booking with none stays none', () => {
    expect(slotMainPerson({ colType: 'room', colId: 'r1' }, { booking: { therapist: { id: 'tA' } } })).toBeNull();
    expect(slotMainPerson({ colType: 'room', colId: 'r1' }, { isReschedule: true, booking: {} })).toBeNull();
  });
});

describe('combo step hold (ZNLY-791)', () => {
  const combo = () => ({ id: 'c', date: '2026-12-08', start_time: '09:00', end_time: '10:00', therapist_id: null, booking_combo_items: [
    { id: 'i0', therapist_id: null, start_time: '09:00', end_time: '09:30' }, { id: 'i1', therapist_id: null, start_time: '09:30', end_time: '10:00' }] });
  it('changes that step only: the sibling and the booking row stay', () => {
    const out = comboLinePatch({ itemId: 'i0', therapistId: 't1', start: '11:00' })(combo());
    expect(out.booking_combo_items[0]).toMatchObject({ therapist_id: 't1', start_time: '11:00', end_time: '11:30' });
    expect(out.booking_combo_items[1]).toEqual(combo().booking_combo_items[1]);
    expect([out.start_time, out.end_time, out.therapist_id]).toEqual(['09:00', '10:00', null]);
  });
  it('a time-only patch leaves the person alone; heldPatchFor picks the combo patch for a combo line', () => {
    const out = heldPatchFor({ isComboLine: true, comboItemId: 'i1', newStartTime: '12:00', timeOnly: true })(combo());
    expect(out.booking_combo_items[1]).toMatchObject({ therapist_id: null, start_time: '12:00', end_time: '12:30' });
    const un = heldPatchFor({ isComboLine: true, comboItemId: 'i1', newStartTime: '12:00', targetColId: 'unassigned' })(combo());
    expect(un.booking_combo_items[1].therapist_id).toBe(null);
  });
  it('a shared reassign is unchanged', () => {
    expect(heldPatchFor({ isSharedReassign: true, sourceColId: 't1', targetColId: 't3' })(find(data(), 's')).booking_therapists.map((bt) => bt.therapist_id)).toEqual(['t3', 't2']);
  });
});
