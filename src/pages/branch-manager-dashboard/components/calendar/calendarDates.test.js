import { describe, it, expect } from 'vitest';
import { bookingLengthMinutes, calculateEndTime, formatRangeTitle, getDateRange } from './calendarDates';

// ZNLY-516: the drag preview and the drop's end time use the booking's own length, not the service default.
describe('bookingLengthMinutes', () => {
  it('uses the resized start→end over the service default', () => {
    expect(bookingLengthMinutes({ startTime: '10:00:00', endTime: '11:15:00', serviceDuration: 60 })).toBe(75);
    expect(bookingLengthMinutes({ startTime: '10:00', endTime: '10:30', serviceDuration: 60 })).toBe(30);
  });
  it('falls back to the service length when there is no usable end', () => {
    expect(bookingLengthMinutes({ startTime: '10:00', serviceDuration: 45 })).toBe(45);
    expect(bookingLengthMinutes({ startTime: '10:00', endTime: '10:00', serviceDuration: 45 })).toBe(45);
  });
  it('falls back to 60 with neither', () => {
    expect(bookingLengthMinutes({})).toBe(60);
    expect(bookingLengthMinutes(null)).toBe(60);
  });
  it('drives the dropped end time', () => {
    expect(calculateEndTime(14, 0, bookingLengthMinutes({ startTime: '10:00', endTime: '11:15', serviceDuration: 60 }))).toBe('15:15');
  });
});

// ZNLY-554: the header title names the same first and last day as the columns (getDateRange), in every view.
describe('formatRangeTitle', () => {
  it('week on a Wednesday runs Sunday to Saturday, like the columns', () => {
    expect(getDateRange('2026-12-09', 'week')).toEqual({ start: '2026-12-06', end: '2026-12-12' });
    expect(formatRangeTitle('2026-12-09', 'week')).toBe('6 Dec – 12 Dec 2026');
    expect(formatRangeTitle('2026-12-09', 'week', { withYear: false })).toBe('6 Dec – 12 Dec');
  });
  it('a month-boundary week crosses into the next year', () => {
    expect(formatRangeTitle('2026-12-30', 'week')).toBe('27 Dec – 2 Jan 2027');
  });
  it('4-day and day views', () => {
    expect(formatRangeTitle('2026-12-09', '4day')).toBe('9 Dec – 12 Dec 2026');
    expect(formatRangeTitle('2026-12-09', 'day')).toBe('Wed 9 Dec 2026');
    expect(formatRangeTitle('2026-12-09', 'day', { withYear: false })).toBe('Wed 9 Dec');
    expect(formatRangeTitle('2026-12-09', 'month')).toBe('December 2026');
  });
});
