import { describe, it, expect } from 'vitest';
import { monthCells, quickPicks } from './CalendarDatePicker';

describe('monthCells', () => {
  it('starts on the Monday before the 1st (like MiniMonthCalendar) and keeps only rows that start in or before the month', () => {
    const rows = monthCells('2026-12-01'); // 1 Dec 2026 is a Tuesday
    expect(rows[0][0]).toBe('2026-11-30');
    expect(rows.length).toBe(5);
    expect(rows.at(-1)[6]).toBe('2027-01-03');
  });
  it('a month starting on Sunday begins the Monday before', () => {
    expect(monthCells('2026-11-01')[0][0]).toBe('2026-10-26'); // Sun 1 Nov 2026
  });
  it('keeps a sixth row when the month needs it', () => {
    expect(monthCells('2027-08-01').length).toBe(6); // Sun 1st, 31 days
    expect(monthCells('2027-01-01').length).toBe(5); // Fri 1st
  });
});

describe('quickPicks', () => {
  it('counts from today', () => {
    const p = Object.fromEntries(quickPicks('2026-12-08').map((q) => [q.label, q.date]));
    expect(p).toMatchObject({ Today: '2026-12-08', Tomorrow: '2026-12-09', 'Next week': '2026-12-15', 'In 6 months': '2027-06-08', 'Last month': '2026-11-08' });
  });
});
