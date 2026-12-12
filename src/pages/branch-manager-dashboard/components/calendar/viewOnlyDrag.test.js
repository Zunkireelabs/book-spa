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

describe('staff / room header reorder (ZNLY-666 / ZNLY-697)', () => {
  it('a view-only login gets no header reorder (no grip, no hold-drag): the order it would save is a write 505 refuses', async () => {
    const { canReorderColumns } = await import('./calendarLayout');
    expect(canReorderColumns('admin_viewer')).toBe(false);
    for (const r of ['staff', 'manager', 'admin']) expect(canReorderColumns(r)).toBe(true);
    expect(canReorderColumns(undefined)).toBe(false);
  });
});
