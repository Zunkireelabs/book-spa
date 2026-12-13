import { describe, it, expect } from 'vitest';
import { formatClockRangeBare as f } from './clockTime';
describe('formatClockRangeBare', () => {
  it('says am/pm once at the end when both ends share it, keeps both when they differ', () => {
    expect(f('10:00', '11:30', false)).toBe('10:00–11:30am');
    expect(f('09:00', '12:00', false)).toBe('9:00am–12:00pm');
    expect(f('21:00', '24:00', false)).toBe('9:00pm–12:00am');
    expect(f('14:30', '16:30', true)).toBe('14:30–16:30');
  });
});
