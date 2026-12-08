import { describe, it, expect } from 'vitest';
import { comboLineItems, comboInheritProblems } from './comboLines';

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
