import { describe, it, expect } from 'vitest';
import { birthdayWeekLabel } from './birthdayWeek';

describe('birthdayWeekLabel', () => {
  it('shows from 3 days before to 3 days after', () => {
    expect(birthdayWeekLabel('1990-03-12', '2026-03-09')).toBe('Birthday this week · 12 Mar');
    expect(birthdayWeekLabel('1990-03-12', '2026-03-15')).toBe('Birthday this week · 12 Mar');
  });
  it('is empty outside the window or without a DOB', () => {
    expect(birthdayWeekLabel('1990-03-12', '2026-03-08')).toBe('');
    expect(birthdayWeekLabel('1990-03-12', '2026-03-16')).toBe('');
    expect(birthdayWeekLabel(null, '2026-03-12')).toBe('');
  });
  it('crosses the year end', () => {
    expect(birthdayWeekLabel('1990-01-01', '2026-12-30')).toBe('Birthday this week · 1 Jan');
  });
});
