import { describe, it, expect } from 'vitest';
import { comboLineItems } from './comboLines';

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
