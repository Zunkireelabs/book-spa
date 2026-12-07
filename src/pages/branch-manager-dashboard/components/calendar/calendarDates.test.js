import { describe, it, expect } from 'vitest';
import { bookingLengthMinutes, calculateEndTime } from './calendarDates';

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
