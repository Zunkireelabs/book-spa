import { describe, it, expect } from 'vitest';
import { dropColumnId, DAY_COLUMN_ID } from './calendarDates';

// ZNLY-537: a drop on a 4-day / week day column keeps the booking's own staff (or room); 'all' is never saved as an id.
describe('dropColumnId', () => {
  it('day column keeps the source column', () => {
    expect(dropColumnId(DAY_COLUMN_ID, 'therapist-1')).toBe('therapist-1');
    expect(dropColumnId('all', 'unassigned')).toBe('unassigned');
    expect(dropColumnId('all', null)).toBe('unassigned');
  });
  it('a staff / room column is the target (Day view reassign still works)', () => {
    expect(dropColumnId('therapist-2', 'therapist-1')).toBe('therapist-2');
    expect(dropColumnId('unassigned', 'therapist-1')).toBe('unassigned');
  });
  it('no column means unassigned', () => {
    expect(dropColumnId(undefined, 'therapist-1')).toBe('unassigned');
  });
});
