// ZNLY-707: two combo parts of one booking in the same column must not share a draggable id / list key (the "+N" list reused the bare id).
import { describe, it, expect } from 'vitest';
import { cardDragId } from './CalendarBookingCard';

describe('cardDragId', () => {
  const part = (i) => ({ id: 'BK-1', bookingId: 'u1', _colTherapistId: 't1', _comboIndex: i });
  it('gives each combo part its own id, even in one column', () => {
    expect(cardDragId(part(0))).toBe('u1__t1__c0');
    expect(cardDragId(part(1))).toBe('u1__t1__c1');
  });
  it('keeps the plain forms for other cards', () => {
    expect(cardDragId({ id: 'BK-1', bookingId: 'u1', _colTherapistId: 't1' })).toBe('u1__t1');
    expect(cardDragId({ id: 'BK-1', bookingId: 'u1', _colRoomId: 'r1' })).toBe('u1__r1');
    expect(cardDragId({ id: 'BK-1', bookingId: 'u1' })).toBe('u1');
  });
});

describe('refuseText (ZNLY-707)', () => {
  it('tells an own-only login to ask a manager', async () => {
    const { refuseText } = await import('./CalendarBookingCard');
    expect(refuseText({}, true)).toBe('Ask a manager to move this booking.');
    expect(refuseText({ date: '2026-12-14', startTime: '10:00' }, false)).toMatch(/Open it to change the time or staff\.$/);
  });
});
