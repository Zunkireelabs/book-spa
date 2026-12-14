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

describe('own-bookings-only staff (ZNLY-701): not given a move, by mouse or touch', () => {
  const movable = { status: 'Pending', paymentStatus: 'unpaid' };
  it('canDragBooking is false for own-only; normal staff, manager and admin are unchanged', async () => {
    const { viewerAccess } = await import('../../../../services/dataMasking');
    const own = viewerAccess({ role: 'staff', calendar_visibility: 'own' }).ownOnly;
    const staff = viewerAccess({ role: 'staff', calendar_visibility: 'all' }).ownOnly;
    const manager = viewerAccess({ role: 'manager', calendar_visibility: 'own' }).ownOnly;
    const admin = viewerAccess({ role: 'admin', calendar_visibility: 'all' }).ownOnly;
    expect([own, staff, manager, admin]).toEqual([true, false, false, false]);
    expect(canDragBooking(movable, false, own)).toBe(false);          // disabled draggable: no mouse drag, no touch hold, no pick
    for (const o of [staff, manager, admin]) expect(canDragBooking(movable, false, o)).toBe(true);
  });
});
