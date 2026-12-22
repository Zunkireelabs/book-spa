import { describe, it, expect } from 'vitest';
import { layoutSequential, moveStep, runsPastMidnight } from './comboSequence';
import * as comboLines from './comboLines';

const parts = [
  { componentId: 'c1', serviceId: 's1', durationMinutes: 60 },
  { componentId: 'c2', serviceId: 's2', durationMinutes: 90 },
];

describe('layoutSequential (ZNLY-791): steps back to back, unassigned', () => {
  it('60 + 90 min at 10:00 start at 10:00 and 11:00, in order, with no staff or room', () => {
    const rows = layoutSequential(parts, '10:00');
    expect(rows.map((r) => [r.service_id, r.start_time, r.display_order, r.therapist_id, r.room_id])).toEqual([
      ['s1', '10:00:00', 0, null, null], ['s2', '11:00:00', 1, null, null]]);
  });
  it('reordering swaps them and the second start becomes 10:00 + the first duration', () => {
    const rows = layoutSequential(moveStep(parts, 1, -1), '10:00');
    expect(rows.map((r) => [r.service_id, r.start_time, r.display_order])).toEqual([['s2', '10:00:00', 0], ['s1', '11:30:00', 1]]);
  });
  it('the booking length is the sum of the durations (last step ends at start + 150)', () => {
    const rows = layoutSequential(parts, '10:00');
    const last = parts[1].durationMinutes;
    const [h, m] = rows[1].start_time.split(':').map(Number);
    expect(h * 60 + m + last).toBe(10 * 60 + 150);
  });
  it('a staff member kept on a step is passed through; a missing one stays null', () => {
    expect(layoutSequential([{ ...parts[0], therapistId: 't1' }, parts[1]], '10:00').map((r) => r.therapist_id)).toEqual(['t1', null]);
  });
  it('moveStep keeps the list when a move would fall off either end', () => {
    expect(moveStep(parts, 0, -1)).toEqual(parts);
    expect(moveStep(parts, 1, 1)).toEqual(parts);
  });
});

describe('past midnight (ZNLY-791): never wrap onto the same date', () => {
  const two = [{ componentId: 'a', serviceId: 's1', durationMinutes: 90 }, { componentId: 'b', serviceId: 's2', durationMinutes: 90 }];
  it('23:00 with two 90-minute steps runs past midnight; 20:00 does not', () => {
    expect(runsPastMidnight(two, '23:00')).toBe(true);
    expect(runsPastMidnight(two, '20:00')).toBe(false);
  });
  it('ending exactly at 24:00 is refused, like the server (end_time <= start_time); one minute earlier is fine', () => {
    expect(runsPastMidnight(two, '21:00')).toBe(true);
    expect(runsPastMidnight(two, '20:59')).toBe(false);
    expect(runsPastMidnight([{ ...two[0], durationMinutes: 60 }], '23:00')).toBe(true);
  });
  it('layoutSequential refuses instead of wrapping step 2 to 00:30', () => {
    expect(() => layoutSequential(two, '23:00')).toThrow(/midnight/);
    expect(layoutSequential(two, '20:00').map((r) => r.start_time)).toEqual(['20:00:00', '21:30:00']);
  });
});

describe('comboLines.js keeps what the booking paths use', () => {
  it('exports the line builder (back to back); the inherited-staff and room-plan helpers went with the per-step settings (migration 526)', () => {
    expect(Object.keys(comboLines).sort()).toEqual(['comboLineItems', 'comboOffsets']);
  });
});
