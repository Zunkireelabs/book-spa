import { describe, it, expect } from 'vitest';
import { comboLineItems, comboOffsets } from './comboLines';

const c = (serviceId, durationMinutes, o = {}) => ({ serviceId, durationMinutes, componentId: `c-${serviceId}`, ...o });

describe('comboLineItems', () => {
  it('every step starts when the one before it ends (back to back)', () => {
    const rows = comboLineItems({ date: '2026-12-10', startTime: '10:00', components: [c('a', 60), c('b', 30), c('c', 45)] });
    expect(rows.map((r) => r.start_time)).toEqual(['10:00:00', '11:00:00', '11:30:00']);
    expect(rows.map((r) => r.display_order)).toEqual([0, 1, 2]);
    expect(rows[0]).toMatchObject({ component_id: 'c-a', service_id: 'a', therapist_id: null, room_id: null, date: '2026-12-10' });
  });
  it('keeps the staff and room it is given, and falls back to the booking room', () => {
    const rows = comboLineItems({ date: '2026-12-10', startTime: '09:30:00', roomId: 'r1', components: [c('a', 30, { therapistId: 't1' }), c('b', 30, { roomId: 'r2' })] });
    expect(rows.map((r) => [r.therapist_id, r.room_id, r.start_time])).toEqual([['t1', 'r1', '09:30:00'], [null, 'r2', '10:00:00']]);
  });
  it('a step with no length adds nothing; an unknown key is ignored', () => {
    expect(comboOffsets([c('a', 0), c('b', 30, { extra: 1 })])).toEqual([{ start: 0, end: 0 }, { start: 0, end: 30 }]);
    expect(comboOffsets([c('a', 60), c('b', 30, { extra: 1 })])).toEqual([{ start: 0, end: 60 }, { start: 60, end: 90 }]);
  });
  it('no components -> no lines', () => {
    expect(comboLineItems({ date: '2026-12-10', startTime: '10:00', components: [] })).toEqual([]);
  });
});
