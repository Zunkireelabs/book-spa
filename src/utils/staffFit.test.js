import { describe, it, expect } from 'vitest';
import { eligibleFor, staffPickIncomplete, arrangeByTime, staffDayRanges, rangeLabel, pillRange, offStaffReasons, offDayLabel, offReasonFor, staffHeldByOthers, pickedRowStatus, pickedRowStatusMulti, clockToMin, pickProblems, fillFreeStaff, undoFill, overlapNote, overlapLine, ownRowBookings, singleMoveOverlap , customerOverlap } from './staffFit';

const P = (id, name) => ({ id, name });
const people = [P('a', 'Asha'), P('b', 'Bishnu'), P('c', 'Chhori'), P('d', 'Dil')];
const bk = (id, th, s, e, extra = {}) => ({ id, date: '2026-11-20', status: 'Confirmed', therapist_id: th, start_time: s, end_time: e, ...extra });

describe('staffDayRanges', () => {
  it('collects active bookings of the day per person, skipping excluded and cancelled', () => {
    const r = staffDayRanges([
      bk('1', 'a', '13:00:00', '14:00:00'),
      bk('2', 'a', '15:00:00', '16:00:00', { status: 'Cancelled' }),
      bk('3', 'b', '13:00:00', '14:00:00', { id: 'self' }),
      bk('4', 'c', '09:00:00', '10:00:00', { therapist_id: null, booking_therapists: [{ therapist_id: 'c' }, { therapist_id: 'd' }] }),
      { ...bk('5', 'a', '13:00:00', '14:00:00'), date: '2026-11-21' },
    ], { date: '2026-11-20', excludeBookingId: 'self' });
    expect(r.a).toEqual([{ start: 780, end: 840, customer: '', service: '' }]);
    expect(r.b).toBeUndefined();
    expect(Object.keys(r).sort()).toEqual(['a', 'c', 'd']);
  });

  it('a combo holds each person for the step\'s own time, not the whole booking (ZNLY-791)', () => {
    const r = staffDayRanges([
      bk('1', null, '10:00:00', '11:00:00', { booking_combo_items: [
        { therapist_id: 'a', start_time: '10:00:00', end_time: '10:30:00', service: { name: 'Face' } },
        { therapist_id: 'b', start_time: '10:30:00', end_time: '11:00:00', service: { name: 'Foot' } },
        { therapist_id: null, start_time: '10:30:00', end_time: '11:00:00' },
      ] }),
    ], { date: '2026-11-20' });
    expect(r.a).toEqual([{ start: 600, end: 630, customer: '', service: 'Face' }]);
    expect(r.b).toEqual([{ start: 630, end: 660, customer: '', service: 'Foot' }]);
  });
});

describe('arrangeByTime', () => {
  const slot = { slotStart: 14 * 60, slotEnd: 15 * 60 };
  it('splits free / busy / off; busy keeps its overlapping range', () => {
    const r = arrangeByTime(people, { ...slot, rangesById: { a: [{ start: 810, end: 870 }] }, offById: { d: 'On leave' } });
    expect(r.free.map((x) => x.person.id)).toEqual(['b', 'c']);
    expect(r.busy[0].person.id).toBe('a');
    expect(r.busy[0].busyRange).toEqual({ start: 810, end: 870 });
    expect(r.off[0].reason).toBe('On leave');
  });
  it('back-to-back is not busy', () => {
    const r = arrangeByTime(people, { ...slot, rangesById: { a: [{ start: 780, end: 840 }] } });
    expect(r.busy).toHaveLength(0);
  });
  it('best fit: fewest booked minutes, then last person, then A-Z; only eligible; at most max', () => {
    const rangesById = { a: [{ start: 540, end: 660 }], b: [{ start: 540, end: 570 }], c: [{ start: 540, end: 570 }] };
    expect(arrangeByTime(people, { ...slot, rangesById }).bestIds).toEqual(['d']);
    expect(arrangeByTime(people, { ...slot, rangesById, max: 2 }).bestIds).toEqual(['d', 'b']);
    expect(arrangeByTime(people, { ...slot, rangesById, max: 2, lastStaffId: 'c' }).bestIds).toEqual(['d', 'c']);
    expect(arrangeByTime(people, { ...slot, rangesById, max: 2, eligibleIds: ['a', 'c'] }).bestIds).toEqual(['c', 'a']);
  });
  it('someone who cannot do the service is never best fit and sorts below', () => {
    const r = arrangeByTime(people, { ...slot, eligibleIds: ['c'], max: 2 });
    expect(r.bestIds).toEqual(['c']);
    expect(r.free[0].person.id).toBe('c');
  });
  it('nobody free -> no best fit, noneFree', () => {
    const all = { a: [{ start: 840, end: 900 }], b: [{ start: 840, end: 900 }], c: [{ start: 840, end: 900 }], d: [{ start: 840, end: 900 }] };
    const r = arrangeByTime(people, { ...slot, rangesById: all });
    expect(r.noneFree).toBe(true);
    expect(r.bestIds).toEqual([]);
  });
  it('off people are never best fit', () => {
    const r = arrangeByTime(people, { ...slot, offById: { a: 'Off today', b: 'Off today', c: 'Off today' } });
    expect(r.bestIds).toEqual(['d']);
  });
});

describe('labels and off reasons', () => {
  it('formats ranges', () => {
    expect(rangeLabel(13 * 60 + 15, 14 * 60)).toBe('1:15–2:00pm');
    expect(rangeLabel(11 * 60 + 30, 12 * 60 + 15)).toBe('11:30am–12:15pm');
    expect(pillRange(13 * 60, 14 * 60 + 30)).toBe('1:00–2:30pm');
  });
  it('offStaffReasons reads attendance and roster day-off', () => {
    const r = offStaffReasons(people, { attendanceMap: { a: 'Leave', b: 'Absent' }, shiftsByTherapist: { c: { d1: { works: false, source: 'weekly' } }, d: { d1: { works: false, source: 'none' } } }, date: 'd1' });
    expect(r).toEqual({ a: 'On leave', b: 'Off today', c: 'Off today' });
  });
});

describe('staffPickIncomplete', () => {
  it('couple + staff required needs 2 picks when assigning', () => {
    expect([0, 1, 2].map((count) => staffPickIncomplete({ isCouple: true, count }))).toEqual([true, true, false]);
  });
  it('couple on New booking: 0 ok, 1 incomplete, 2 ok', () => {
    expect([0, 1, 2].map((count) => staffPickIncomplete({ isCouple: true, count, zeroOk: true }))).toEqual([false, true, false]);
  });
  it('single service: assigning needs 1, New booking needs none', () => {
    expect([0, 1].map((count) => staffPickIncomplete({ count }))).toEqual([true, false]);
    expect([0, 1].map((count) => staffPickIncomplete({ count, zeroOk: true }))).toEqual([false, false]);
  });
  it('staff optional: no rule applies', () => {
    expect(staffPickIncomplete({ isCouple: true, optional: true, count: 1 })).toBe(false);
    expect(staffPickIncomplete({ optional: true, count: 0 })).toBe(false);
  });
});


describe('group staff (ZNLY-303)', () => {
  const G = (idx, staffId, start = 840, end = 900, serviceId = 's') => ({ idx, staffId, start, end, serviceId });
  const people = [{ id: 'a', name: 'Asha' }, { id: 'b', name: 'Bina' }, { id: 'c', name: 'Cara' }];

  describe('staffHeldByOthers', () => {
    it('a person picked for one guest is held for every other overlapping guest', () => {
      expect(staffHeldByOthers([G(0, 'a'), G(1, ''), G(2, 'b')])).toEqual({ 0: { b: 2 }, 1: { a: 0, b: 2 }, 2: { a: 0 } });
    });
    it('non-overlapping guests may share a person', () => {
      expect(staffHeldByOthers([G(0, 'a', 840, 900), G(1, '', 900, 960)])).toEqual({ 0: {}, 1: {} });
    });
    it('a guest never holds a person against themselves', () => {
      expect(staffHeldByOthers([G(0, 'a')])[0]).toEqual({});
    });
  });

  describe('pickProblems', () => {
    const rangesById = { b: [{ start: 870, end: 930 }] };
    it('flags busy with the overlapping range, off, and the later guest of a same-person clash', () => {
      const p = pickProblems([G(0, 'a'), G(1, 'b'), G(2, 'c'), G(3, 'a')], { rangesById, offById: { c: 'Off today' } });
      expect(p[1]).toEqual({ kind: 'busy', staffId: 'b', range: { start: 870, end: 930 } });
      expect(p[2]).toMatchObject({ kind: 'off', staffId: 'c' });
      expect(p[3]).toEqual({ kind: 'clash', staffId: 'a', withIdx: 0 });
      expect(p[0]).toBeUndefined();
    });
    it('ignores guests without staff and a booking that ends when the slot starts', () => {
      expect(pickProblems([G(0, ''), G(1, 'a')], { rangesById: { a: [{ start: 780, end: 840 }] } })).toEqual({});
    });
    it('re-check: a pick that was free stops fitting when the booked range moves onto the slot', () => {
      const guests = [G(0, 'a')];
      expect(pickProblems(guests, { rangesById: {} })).toEqual({});
      expect(pickProblems(guests, { rangesById: { a: [{ start: 800, end: 860 }] } })[0].kind).toBe('busy');
    });
  });

  describe('fillFreeStaff + undoFill', () => {
    it('fills empty guests only, a different free person each, never Busy/Off, never a manual pick', () => {
      const r = fillFreeStaff([G(0, 'c'), G(1, ''), G(2, '')], { people, rangesById: {}, offById: {} });
      expect(r.picks).toEqual({ 1: 'a', 2: 'b' });
      expect(r.filled).toEqual([1, 2]);
      expect(r.unfilled).toEqual([]);
    });
    it('skips busy and off people and reports guests nobody is free for', () => {
      const r = fillFreeStaff([G(0, ''), G(1, ''), G(2, '')], { people, rangesById: { a: [{ start: 840, end: 900 }] }, offById: { b: 'Off today' } });
      expect(r.picks).toEqual({ 0: 'c' });
      expect(r.unfilled).toEqual([1, 2]);
    });
    it('Best fit (eligible, fewest booked minutes) goes first', () => {
      const r = fillFreeStaff([G(0, '')], { people, rangesById: { a: [{ start: 0, end: 60 }] }, eligibility: { lists: { s: ['a', 'b'] }, home: { a: 'B', b: 'B', c: 'B' }, names: {} }, branchId: 'B' });
      expect(r.picks).toEqual({ 0: 'b' });
    });
    it('Undo restores exactly what was empty and leaves later manual changes alone', () => {
      const r = fillFreeStaff([G(0, 'c'), G(1, ''), G(2, '')], { people });
      expect(undoFill({ 0: 'c', 1: 'a', 2: 'b' }, r.picks)).toEqual({ 0: 'c', 1: '', 2: '' });
      expect(undoFill({ 0: 'c', 1: 'a', 2: 'c' }, r.picks)).toEqual({ 0: 'c', 1: '', 2: 'c' });
    });
  });
});

describe('arrangeByTime excludeIds (Best fit only from pickable staff)', () => {
  const ppl = [{ id: 'a', name: 'Asha' }, { id: 'b', name: 'Bina' }];
  it('never tags an excluded person as best fit, the next free one gets it', () => {
    const r = arrangeByTime(ppl, { slotStart: 840, slotEnd: 900, excludeIds: new Set(['a']) });
    expect(r.bestIds).toEqual(['b']);
  });
  it('no best fit when every free person is excluded; busy/off are never best either', () => {
    expect(arrangeByTime(ppl, { slotStart: 840, slotEnd: 900, excludeIds: new Set(['a', 'b']) }).bestIds).toEqual([]);
    const r = arrangeByTime(ppl, { slotStart: 840, slotEnd: 900, rangesById: { a: [{ start: 850, end: 880 }] }, offById: { b: 'Off today' } });
    expect(r.bestIds).toEqual([]);
  });
});

describe('ZNLY-310 Off label follows the slot date', () => {
  it('keeps "Off today" for today, names the day otherwise', () => {
    expect(offDayLabel('2026-11-22', '2026-11-22')).toBe('Off today');
    expect(offDayLabel(undefined, '2026-11-22')).toBe('Off today');
    expect(offDayLabel('2026-11-23', '2026-11-22')).toBe('Off Mon 23 Nov');
  });
  it('rewrites only the "Off today" reason, never leave', () => {
    expect(offReasonFor('Off today', '2026-11-23', '2026-11-22')).toBe('Off Mon 23 Nov');
    expect(offReasonFor('On leave', '2026-11-23', '2026-11-22')).toBe('On leave');
    expect(offReasonFor('Off today', '2026-11-22', '2026-11-22')).toBe('Off today');
  });
});

describe('ZNLY-310 combo step holds', () => {
  const steps = [
    { idx: 0, staffId: 'a', start: 840, end: 900 },  // 2:00-3:00
    { idx: 1, staffId: '', start: 840, end: 870 },   // concurrent 2:00-2:30
    { idx: 2, staffId: 'b', start: 900, end: 920 },  // sequential 3:00-3:20
  ];
  it('holds the person of an overlapping step', () => {
    expect(staffHeldByOthers(steps)[1]).toEqual({ a: 0 });
  });
  it('lets sequential steps share a person', () => {
    expect(staffHeldByOthers(steps)[2]).toEqual({});
    expect(staffHeldByOthers([{ ...steps[0] }, { idx: 2, staffId: 'a', start: 900, end: 920 }])[2]).toEqual({});
  });
});

describe('ZNLY-310 pickedRowStatus', () => {
  const k = { id: 'k', name: 'Kebisha S.' };
  const slot = { start: 840, end: 900 }; // 2:00-3:00pm
  const T = '2026-11-22';
  it('free', () => {
    expect(pickedRowStatus(k, { slot, date: T, today: T })).toEqual({ name: 'Kebisha S.', statusLine: 'Free 2:00–3:00pm', pill: 'free', problem: '' });
  });
  it('busy: problem unless busyOk', () => {
    const rangesById = { k: [{ start: 810, end: 855 }] };
    const r = pickedRowStatus(k, { slot, rangesById, date: T, today: T });
    expect(r.pill).toBe('busy'); expect(r.statusLine).toMatch(/^Busy /); expect(r.problem).toMatch(/^Kebisha S\. is busy /);
    expect(pickedRowStatus(k, { slot, rangesById, date: T, today: T, busyOk: true }).problem).toBe('');
  });
  it('off today and off on another date use the list wording', () => {
    expect(pickedRowStatus(k, { slot, offById: { k: 'Off today' }, date: T, today: T }).problem).toBe('Kebisha S. is off today');
    const r = pickedRowStatus(k, { slot, offById: { k: 'Off today' }, date: '2026-11-23', today: T });
    expect(r.problem).toBe('Kebisha S. is off Mon 23 Nov'); expect(r.pill).toBe(null); expect(r.statusLine).toBe('Off Mon 23 Nov');
    expect(pickedRowStatus(k, { slot, offById: { k: 'On leave' }, date: T, today: T }).problem).toBe('Kebisha S. is on leave');
  });
  it('no time / NaN / no person = plain row', () => {
    expect(pickedRowStatus(k, { slot: null, offById: { k: 'Off today' } })).toEqual({ name: 'Kebisha S.', statusLine: '', pill: null, problem: '' });
    expect(pickedRowStatus(k, { slot: { start: NaN, end: 900 } }).statusLine).toBe('');
    expect(pickedRowStatus(null).name).toBe('');
  });
});

describe('ZNLY-318 pickedRowStatusMulti', () => {
  const T0 = '2026-11-22';
  const a = { id: 'a', name: 'Asha' }; const b = { id: 'b', name: 'Bina' };
  const slot = { start: 14 * 60, end: 15 * 60 };
  it('nobody picked: empty', () => {
    expect(pickedRowStatusMulti([], { slot, date: T0, today: T0 })).toEqual({ names: [], statusLine: '', pill: null, problem: '' });
  });
  it('both free: Free, no problem', () => {
    const r = pickedRowStatusMulti([a, b], { slot, date: T0, today: T0 });
    expect(r.names).toEqual(['Asha', 'Bina']);
    expect(r.pill).toBe('free'); expect(r.problem).toBe(''); expect(r.statusLine).toMatch(/^Free/);
  });
  it('one off: that problem wins', () => {
    const r = pickedRowStatusMulti([a, b], { slot, offById: { b: 'Off today' }, date: T0, today: T0 });
    expect(r.problem).toMatch(/Bina is off today/);
    expect(r.pill).toBeNull();
  });
});

describe('ZNLY-318 clockToMin', () => {
  it('parses HH:MM and HH:MM:SS, null-safe', () => {
    expect(clockToMin('13:45:00')).toBe(825);
    expect(clockToMin('09:05')).toBe(545);
    expect(clockToMin('')).toBeNull();
    expect(clockToMin(null)).toBeNull();
    expect(clockToMin('xx')).toBeNull();
  });
});

describe('allowOverlap (ZNLY-389)', () => {
  const guests = [{ idx: 0, staffId: 's1', start: 600, end: 660 }, { idx: 1, staffId: 's1', start: 630, end: 690 }];
  const rangesById = { s1: [{ start: 620, end: 700 }] };
  it('flags busy / clash by default', () => {
    expect(Object.keys(pickProblems(guests, { rangesById })).length).toBeGreaterThan(0);
    expect(Object.keys(staffHeldByOthers(guests)[1]).length).toBe(1);
  });
  it('flags nothing when the org allows overlap', () => {
    expect(pickProblems(guests, { rangesById, allowOverlap: true })).toEqual({});
    expect(staffHeldByOthers(guests, { allowOverlap: true })[1]).toEqual({});
  });
  it('a busy pick has no problem text when busyOk', () => {
    const r = pickedRowStatus({ id: 's1', name: 'Sami' }, { slot: { start: 600, end: 660 }, rangesById, busyOk: true });
    expect(r.pill).toBe('busy'); expect(r.problem).toBe('');
  });
});

describe('overlapNote (ZNLY-404)', () => {
  const day = [
    bk('1', 'a', '11:15:00', '11:45:00', { customer_name: 'Anisha Koirala', service: { name: 'Brows' } }),
    bk('2', 'a', '13:00:00', '14:00:00', { customer_name: 'Ram', service: { name: 'Lash' } }),
    bk('3', 'b', '11:15:00', '11:45:00', { customer_name: 'Sita' }),
  ];
  const at = (h, m = 0) => h * 60 + m;
  it.each([
    ['none: other person', 'c', at(11, 15), at(11, 45), [], null],
    ['none: free slot', 'a', at(12), at(12, 30), [], null],
    ['one clash, labelled', 'a', at(11, 30), at(12), [], { customer: 'Anisha Koirala', service: 'Brows', start: at(11, 15), end: at(11, 45) }],
    ['excluded self', 'a', at(11, 30), at(12), ['1'], null],
    ['touching: end == start is no clash', 'a', at(11, 45), at(12, 30), [], null],
    ['touching: start == end is no clash', 'a', at(10, 30), at(11, 15), [], null],
    ['first of two clashes (earliest)', 'a', at(11, 30), at(13, 30), [], { customer: 'Anisha Koirala', service: 'Brows', start: at(11, 15), end: at(11, 45) }],
  ])('%s', (_n, who, s, e, ex, want) => { expect(overlapNote(who, s, e, day, ex)).toEqual(want); });
  it('own-row clash: two rows of the same booking on one person', () => {
    const own = ownRowBookings([{ staffId: 'a', start: at(15), end: at(16), service: 'Brows' }], null);
    expect(overlapNote('a', at(15, 30), at(16, 30), [...day, ...own])).toEqual({ customer: 'this booking', service: 'Brows', start: at(15), end: at(16) });
  });
  it('one wording, 12h and the clock follows the pref', () => {
    expect(overlapLine({ customer: 'Anisha Koirala', service: 'Brows', start: at(11, 15), end: at(11, 45) })).toBe('⚠ Overlaps Anisha Koirala 11:15–11:45am (Brows). You can still book it.');
  });
  it('pickedRowStatus: note only when overlap is allowed', () => {
    const rangesById = { a: [{ start: at(11, 15), end: at(11, 45), customer: 'Anisha Koirala', service: 'Brows' }] };
    const o = { slot: { start: at(11, 30), end: at(12) }, rangesById };
    expect(pickedRowStatus({ id: 'a', name: 'Asha' }, { ...o, busyOk: true }).note).toMatch(/^⚠ Overlaps Anisha Koirala/);
    expect(pickedRowStatus({ id: 'a', name: 'Asha' }, { ...o, busyOk: false }).note).toBe('');
    expect(pickedRowStatus({ id: 'a', name: 'Asha' }, { ...o, busyOk: false }).problem).toMatch(/is busy/);
  });
});

describe('singleMoveOverlap (1-service reschedule target)', () => {
  const day = [bk('x', 'a', '14:00:00', '14:30:00'), bk('me', 'a', '09:00:00', '09:30:00'), bk('y', 'a', '14:00:00', '14:30:00', { date: '2026-11-21' })];
  const base = { allow: true, staffId: 'a', date: '2026-11-20', startTime: '14:10', minutes: 30, bookings: day, ownId: 'me' };
  it('returns the overlapping booking when the org allows overlaps and the staff member is busy then', () => {
    expect(singleMoveOverlap(base)).toMatchObject({ start: 14 * 60, end: 14 * 60 + 30 });
  });
  it('is null for a free slot, another day, the booking itself, an org that blocks overlaps, or no staff / length', () => {
    expect(singleMoveOverlap({ ...base, startTime: '15:00' })).toBeNull();
    expect(singleMoveOverlap({ ...base, date: '2026-11-22' })).toBeNull();
    expect(singleMoveOverlap({ ...base, startTime: '09:10' })).toBeNull(); // only its own old slot
    expect(singleMoveOverlap({ ...base, allow: false })).toBeNull();
    expect(singleMoveOverlap({ ...base, staffId: null })).toBeNull();
    expect(singleMoveOverlap({ ...base, minutes: 0 })).toBeNull();
  });
});

describe('eligibleFor (ZNLY-418: the staff-list rule, same as the database guard)', () => {
  const idx = {
    lists: { svcA: ['t1', 't2'], svcA2: ['v1'], svcNone: [], svcMulti: ['t1', 'x1'], svcCut: ['x1'] },
    home: { t1: 'B1', t2: 'B1', t3: 'B1', v1: 'B2', v2: 'B2', x1: 'B2' },
    names: { svcA: 'brows', svcA2: 'brows', svcNone: 'lip', svcMulti: 'wax', svcOther: 'wax', svcCut: 'cut' },
  };
  const f = (serviceId, therapistId, branchId = 'B1') => eligibleFor(idx, { serviceId, therapistId, branchId });
  it('no list = everyone can do it', () => {
    expect(f('svcNone', 't3').ok).toBe(true);
    expect(f('svcUnknown', 't3').ok).toBe(true);
  });
  it('with a list only listed staff do it, and the reason is not_listed', () => {
    expect(f('svcA', 't1').ok).toBe(true);
    expect(f('svcA', 't3')).toEqual({ ok: false, reason: 'not_listed' });
  });
  it('rows of another branch never restrict this branch (multi-branch)', () => {
    expect(f('svcMulti', 't3').ok).toBe(false);           // B1 has a row (t1), t3 is not on it
    expect(f('svcMulti', 'v2', 'B2').ok).toBe(false);     // B2 has a row (x1), v2 is not on it
    expect(eligibleFor(idx, { serviceId: 'svcA2', therapistId: 't3', branchId: 'B1' }).ok).toBe(true); // svcA2's only row is at B2
  });
  it('a visitor is judged on the home branch list of the same-named service', () => {
    expect(f('svcA', 'v1').ok).toBe(true);   // v1 (home B2) is on svcA2 'brows' list at home
    expect(f('svcA', 'v2').ok).toBe(true);   // v2 (home B2) is on no list, but svcA has no B2 row, so 'brows' is open at their home
    expect(f('svcCut', 'v2').ok).toBe(false); // 'cut' has a B2 list (x1) and v2 is not on it
    expect(f('svcCut', 'x1').ok).toBe(true);
  });
  it('unknown index / person never locks anyone', () => {
    expect(eligibleFor(null, { serviceId: 'svcA', therapistId: 't3' }).ok).toBe(true);
    expect(eligibleFor(idx, { serviceId: 'svcA', therapistId: 'ghost', branchId: 'B1' }).ok).toBe(false); // no home: judged at the booking branch, not listed
  });
  it('arrangeByTime isEligible: not-eligible people are flagged and never Best fit', () => {
    const r = arrangeByTime(people, { slotStart: 840, slotEnd: 900, isEligible: (p) => p.id !== 'a', max: 1 });
    expect(r.free.find((x) => x.person.id === 'a').eligible).toBe(false);
    expect(r.bestIds).not.toContain('a');
  });
});

describe('customerOverlap: the same customer already booked then', () => {
  const day = [
    { id: 'a', customer_id: 'c1', status: 'Pending', start_time: '14:00:00', end_time: '14:20:00', therapist_id: 'sami', service: { name: 'Brow Tint' } },
    { id: 'b', customer_id: 'c1', status: 'Cancelled', start_time: '15:00:00', end_time: '16:00:00', therapist_id: 'tara' },
    { id: 'c', customer_id: 'c2', status: 'Pending', start_time: '14:00:00', end_time: '15:00:00', therapist_id: 'tara' },
  ];
  it('finds the overlapping booking of that customer', () => {
    expect(customerOverlap('c1', 14 * 60 + 10, 14 * 60 + 40, day)).toEqual({ start: 840, end: 860, service: 'Brow Tint', staffIds: ['sami'] });
  });
  it('ignores touching ends, cancelled bookings, other customers, edited ids and no customer', () => {
    expect(customerOverlap('c1', 14 * 60 + 20, 15 * 60, day)).toBeNull();
    expect(customerOverlap('c1', 15 * 60, 15 * 60 + 30, day)).toBeNull();
    expect(customerOverlap('c1', 840, 860, day, ['a'])).toBeNull();
    expect(customerOverlap(null, 840, 860, day)).toBeNull();
  });
});
