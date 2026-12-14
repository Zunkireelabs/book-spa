import { describe, it, expect } from 'vitest';
import { comboLineItems, comboInheritProblems, comboRoomPlan } from './comboLines';

const c = (serviceId, durationMinutes, defaultTiming = 'sequential', o = {}) => ({ serviceId, durationMinutes, defaultTiming, componentId: `c-${serviceId}`, ...o });

describe('comboLineItems', () => {
  it('sequential components follow each other, concurrent ones start with the previous', () => {
    const rows = comboLineItems({ date: '2026-12-10', startTime: '10:00', components: [c('a', 60), c('b', 30, 'concurrent'), c('c', 45)] });
    expect(rows.map((r) => r.start_time)).toEqual(['10:00:00', '10:00:00', '11:00:00']);
    expect(rows.map((r) => r.display_order)).toEqual([0, 1, 2]);
    expect(rows[0]).toMatchObject({ component_id: 'c-a', service_id: 'a', therapist_id: null, room_id: null, date: '2026-12-10' });
  });
  it('keeps the staff and room it is given, and falls back to the booking room', () => {
    const rows = comboLineItems({ date: '2026-12-10', startTime: '09:30:00', roomId: 'r1', components: [c('a', 30, 'sequential', { therapistId: 't1' }), c('b', 30, 'sequential', { roomId: 'r2' })] });
    expect(rows.map((r) => [r.therapist_id, r.room_id, r.start_time])).toEqual([['t1', 'r1', '09:30:00'], [null, 'r2', '10:00:00']]);
  });
  it('no components -> no lines', () => {
    expect(comboLineItems({ date: '2026-12-10', startTime: '10:00', components: [] })).toEqual([]);
  });
});

// ZNLY-582: the inherited-staff rule. The same cases (K1..K5) run against public_create_combo_booking_items in supabase/tests/znly-582.sql.
describe('comboInheritProblems (inherited staff)', () => {
  const t = (serviceId, minutes, timing, o = {}) => c(serviceId, minutes, timing, { therapistId: 'T', inherited: true, ...o });
  it('K1 sequential lines keep the same staff (touching ends never clash)', () => {
    expect(comboInheritProblems([t('a', 60), t('b', 30)])).toEqual([null, null]);
  });
  it('K2 a concurrent line clashes with the overlapping line holding the same staff', () => {
    expect(comboInheritProblems([t('a', 60), t('b', 30, 'concurrent')])).toEqual([null, 'clash']);
  });
  it('K3 the booking allows overlap: no clash', () => {
    expect(comboInheritProblems([t('a', 60), t('b', 30, 'concurrent')], { allowOverlap: true })).toEqual([null, null]);
  });
  it('K4 a line whose service the staff does not do', () => {
    expect(comboInheritProblems([t('a', 60), t('b', 30)], { eligibleFor: (id, svc) => svc !== 'b' })).toEqual([null, 'not_eligible']);
  });
  it('K5 a later sequential line after the concurrent one is fine', () => {
    expect(comboInheritProblems([t('a', 60), t('b', 30, 'concurrent'), t('c', 45)])).toEqual([null, 'clash', null]);
    expect(comboInheritProblems([t('a', 60), t('b', 30, 'concurrent', { therapistId: null }), t('c', 45)])).toEqual([null, null, null]);
  });
  it('a staff picked for the line itself is not judged; no staff = nothing to judge', () => {
    expect(comboInheritProblems([t('a', 60), t('b', 30, 'concurrent', { inherited: false }), t('c', 30, 'concurrent', { therapistId: null })])).toEqual([null, null, null]);
  });
});

// ZNLY-583: same cases as supabase/tests/znly-583.sql (R1..R8), with the client's step placement.
describe('comboRoomPlan (rooms of combo steps)', () => {
  const caps = { single: 1, couples: 2, other: 1 };
  const step = (key, start, end, sameRoom = true) => ({ key, start, end, sameRoom });
  const plan = (steps, o = {}) => comboRoomPlan(steps, {
    sharedRoomId: 'couples', othersUsed: (r) => (o.used?.[r] || 0), capacityOf: (r) => caps[r], ...o,
  });
  it('2-place room: two concurrent same-room steps both take it', () => {
    expect(plan([step('a', 0, 60), step('b', 0, 30)])).toEqual([
      { roomId: 'couples', own: false, problem: null }, { roomId: 'couples', own: false, problem: null }]);
  });
  it('a third concurrent step loses the room and needs its own pick', () => {
    const p = plan([step('a', 0, 60), step('b', 0, 30), step('c', 0, 30)]);
    expect(p[2]).toEqual({ roomId: null, own: true, problem: 'lost' });
    expect(plan([step('a', 0, 60), step('b', 0, 30), step('c', 0, 30)], { overrides: { c: 'other' } })[2])
      .toEqual({ roomId: 'other', own: true, problem: null });
  });
  it('1-place room: sequential steps share it; a concurrent one does not', () => {
    expect(plan([step('a', 0, 60), step('b', 60, 90)], { sharedRoomId: 'single' }).map((x) => x.problem)).toEqual([null, null]);
    expect(plan([step('a', 0, 60), step('b', 0, 30)], { sharedRoomId: 'single' })[1].problem).toBe('lost');
  });
  it('other bookings count: one place taken leaves room for one step only', () => {
    expect(plan([step('a', 0, 60), step('b', 0, 30)], { used: { couples: 1 } }).map((x) => x.problem)).toEqual([null, 'lost']);
  });
  it('an own-room step: its pick, else the shared room; a picked room without a place is full', () => {
    expect(plan([step('a', 0, 60), step('b', 0, 30, false)])[1]).toEqual({ roomId: 'couples', own: true, problem: null });
    expect(plan([step('a', 0, 60), step('b', 0, 30, false)], { overrides: { b: 'other' }, used: { other: 1 } })[1])
      .toEqual({ roomId: 'other', own: true, problem: 'full' });
  });
  it('no shared room: same-room steps have no room and no problem', () => {
    expect(plan([step('a', 0, 60), step('b', 0, 30)], { sharedRoomId: null })).toEqual([
      { roomId: null, own: false, problem: null }, { roomId: null, own: false, problem: null }]);
  });
});
