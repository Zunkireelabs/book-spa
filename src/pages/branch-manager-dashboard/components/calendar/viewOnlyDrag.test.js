import { describe, it, expect } from 'vitest';
import { canDragBooking } from './CalendarBookingCard';
import { friendlyError } from '../../../../utils/friendlyError';

describe('view-only admin (ZNLY-697)', () => {
  const movable = { status: 'Pending', paymentStatus: 'unpaid' };
  it('cannot pick up a card that others can', () => {
    expect(canDragBooking(movable)).toBe(true);
    expect(canDragBooking(movable, true)).toBe(false);
  });
  it('reads the refusal in plain words', () => {
    expect(friendlyError({ message: "VIEW_ONLY: View-only account: you can't change this." })).toBe("View-only account: you can't change this.");
  });
});
