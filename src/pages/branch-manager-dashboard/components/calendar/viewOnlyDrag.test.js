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

describe('combo step drag (ZNLY-791)', () => {
  const step = { isCombo: true, status: 'Confirmed', paymentStatus: 'unpaid' };
  it('a combo step is draggable in a staff column, but not in view-only, own-only, paid, finished, locked or shared-room cases', () => {
    expect(canDragBooking(step)).toBe(true);
    expect(canDragBooking(step, true)).toBe(false);
    expect(canDragBooking(step, false, true)).toBe(false);
    expect(canDragBooking({ ...step, paymentStatus: 'paid' })).toBe(false);
    expect(canDragBooking({ ...step, status: 'Completed' })).toBe(false);
    expect(canDragBooking({ ...step, isLocked: true })).toBe(false);
    expect(canDragBooking({ ...step, isRoomShared: true })).toBe(false);
  });
  it('a combo step stays fixed in a room column', () => {
    expect(canDragBooking(step, false, false, 'room')).toBe(false);
    expect(canDragBooking({ status: 'Confirmed', paymentStatus: 'unpaid' }, false, false, 'room')).toBe(true);
  });
});
