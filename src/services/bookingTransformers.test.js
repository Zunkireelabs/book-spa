import { describe, it, expect } from 'vitest';
import { excludeRelatedFromPreviousDue , toTitleCase } from './bookingTransformers';

describe('excludeRelatedFromPreviousDue', () => {
  it('removes a previousDue booking whose bookingId matches a related booking id', () => {
    const previousDue = [
      { bookingId: 'booking-0011', bookingNumber: 'BK-20260908-0011', amountDue: 4200 },
    ];
    const related = [
      { id: 'booking-0011', booking_number: 'BK-20260908-0011', base_amount: 4200 },
    ];
    expect(excludeRelatedFromPreviousDue(previousDue, related)).toEqual([]);
  });

  it('keeps a previousDue booking that has no matching related booking (genuine separate due)', () => {
    const previousDue = [
      { bookingId: 'booking-old-01', bookingNumber: 'BK-20260801-0003', amountDue: 1500 },
    ];
    const related = [
      { id: 'booking-0011', booking_number: 'BK-20260908-0011', base_amount: 4200 },
    ];
    expect(excludeRelatedFromPreviousDue(previousDue, related)).toEqual(previousDue);
  });

  it('only removes the overlapping entry, keeping the rest, when previousDue has a mix', () => {
    const previousDue = [
      { bookingId: 'booking-0011', bookingNumber: 'BK-20260908-0011', amountDue: 4200 },
      { bookingId: 'booking-old-01', bookingNumber: 'BK-20260801-0003', amountDue: 1500 },
    ];
    const related = [
      { id: 'booking-0011', booking_number: 'BK-20260908-0011', base_amount: 4200 },
    ];
    expect(excludeRelatedFromPreviousDue(previousDue, related)).toEqual([
      { bookingId: 'booking-old-01', bookingNumber: 'BK-20260801-0003', amountDue: 1500 },
    ]);
  });

  it('returns an empty array when previousDue is empty', () => {
    const related = [{ id: 'booking-0011' }];
    expect(excludeRelatedFromPreviousDue([], related)).toEqual([]);
  });

  it('returns the full previousDue array when related is empty', () => {
    const previousDue = [{ bookingId: 'booking-old-01', amountDue: 1500 }];
    expect(excludeRelatedFromPreviousDue(previousDue, [])).toEqual(previousDue);
  });

  it('treats null/undefined inputs as empty arrays', () => {
    expect(excludeRelatedFromPreviousDue(null, null)).toEqual([]);
    expect(excludeRelatedFromPreviousDue(undefined, undefined)).toEqual([]);
    const previousDue = [{ bookingId: 'booking-old-01', amountDue: 1500 }];
    expect(excludeRelatedFromPreviousDue(previousDue, null)).toEqual(previousDue);
  });
});

describe('visitId (ZNLY-402)', () => {
  it('maps visit_id to visitId; missing = null (own visit)', async () => {
    const { transformBooking } = await import('./bookingTransformers');
    expect(transformBooking({ id: 'x', visit_id: 'v1' }).visitId).toBe('v1');
    expect(transformBooking({ id: 'x' }).visitId).toBeNull();
  });
});

describe('toTitleCase keeps capitals typed on purpose', () => {
  it.each([
    ['mary-jane o\'brien', 'Mary-Jane O\'Brien'],
    ['  ram   sharma ', 'Ram Sharma'],
    ['RAM SHARMA', 'Ram Sharma'],
    ['SITA KC', 'Sita KC'],
    ['QC Scenario', 'QC Scenario'],
    ['KC', 'KC'],
    ['McDonald', 'McDonald'],
    ['sita KC', 'Sita KC'],
  ])('%s -> %s', (input, out) => expect(toTitleCase(input)).toBe(out));
});
