import { describe, it, expect } from 'vitest';
import { buildWeeks, DAYS } from './MiniMonthCalendar';
import { getDateRange } from './calendarDates';

// ZNLY-568: the picker's weeks start on Sunday, like the Week view grid.
describe('MiniMonthCalendar buildWeeks', () => {
  it('the header starts on Sunday', () => {
    expect(DAYS.join('')).toBe('SMTWTFS');
  });
  it('a month starting on Sunday has the 1st in the first column', () => {
    const weeks = buildWeeks(2026, 10); // 1 Nov 2026 is a Sunday
    expect(weeks[0][0]).toMatchObject({ day: 1, month: 10, isOtherMonth: false });
  });
  it('a month starting on Saturday has the 1st in the last column', () => {
    const weeks = buildWeeks(2026, 7); // 1 Aug 2026 is a Saturday
    expect(weeks[0].findIndex((c) => !c.isOtherMonth)).toBe(6);
    expect(weeks[0][6].day).toBe(1);
    expect(weeks[0][0]).toMatchObject({ day: 26, month: 6, isOtherMonth: true });
  });
  it('each row is exactly a Week view range', () => {
    const iso = (c) => new Date(c.year, c.month, c.day).toLocaleDateString('en-CA');
    for (const week of buildWeeks(2026, 11)) {
      expect(getDateRange(iso(week[3]), 'week')).toEqual({ start: iso(week[0]), end: iso(week[6]) });
    }
  });
});
