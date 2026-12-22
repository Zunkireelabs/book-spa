import { describe, it, expect } from 'vitest';
import {
  CUSTOMER_MOVE_REASON, GUEST_CANCEL_REASON, isCustomerMove, isGuestCancel, slotLabel, slotInline, rescheduleLinesFor, moveChipText, movedLines, withMoveHistory,
} from './movedBooking';
import { statusChipFor } from './inboxActions';

const oldRow = (o = {}) => ({ status: 'Cancelled', cancellation_reason: CUSTOMER_MOVE_REASON, moved_to_id: 'n1', updated_at: '2026-12-20T05:34:00Z', ...o });
const clock = (iso) => (iso === '2026-12-20T05:34:00Z' ? '11:19' : '?');

describe('R1: what counts as a customer move', () => {
  it('exact reason + moved_to_id', () => expect(isCustomerMove(oldRow())).toBe(true));
  it('a staff reschedule (other reason, moved_to_id set) is not', () => expect(isCustomerMove(oldRow({ cancellation_reason: 'Client request' }))).toBe(false));
  it('the reason without moved_to_id is not', () => expect(isCustomerMove(oldRow({ moved_to_id: null }))).toBe(false));
  it('a near-miss reason is not', () => expect(isCustomerMove(oldRow({ cancellation_reason: 'Rescheduled by customer' }))).toBe(false));
  it('no row / plain cancel', () => {
    expect(isCustomerMove(null)).toBe(false);
    expect(isCustomerMove({ status: 'Cancelled', cancellation_reason: null, moved_to_id: null })).toBe(false);
  });
  it('guest cancel = Cancelled + the guest-cancel reason', () => {
    expect(isGuestCancel({ status: 'Cancelled', cancellation_reason: GUEST_CANCEL_REASON })).toBe(true);
    expect(isGuestCancel({ status: 'Confirmed', cancellation_reason: GUEST_CANCEL_REASON })).toBe(false);
    expect(isGuestCancel({ status: 'Cancelled', cancellation_reason: 'No Show' })).toBe(false);
  });
});

describe('slot text', () => {
  it('link style has a comma, item style does not', () => {
    expect(slotLabel('2026-12-23', '10:00:00')).toBe('Wed 23 Dec, 10:00am');
    expect(slotInline('2026-12-26', '16:00:00')).toBe('Sat 26 Dec 4:00pm');
  });
  it('no date -> empty', () => expect(slotLabel(null, '10:00:00')).toBe(''));
});

describe('R4: the chip on the old online-booking item', () => {
  const row = (booking, move) => ({ type: 'new_online_booking', booking, move });
  it('customer move -> "Moved by customer · <the NEW row created_at>" (D2)', () =>
    expect(moveChipText(row(oldRow(), { movedAt: '2026-12-20T05:34:00Z' }), clock)).toBe('Moved by customer · 11:19'));
  it('customer move whose new row is unreadable -> no time, still not the wrong person', () =>
    expect(moveChipText(row(oldRow(), null), clock)).toBe('Moved by customer'));
  it('guest cancel -> "Cancelled by customer · <the cancel item time>", never the booking updated_at (opening it moves that)', () => {
    const b = { status: 'Cancelled', cancellation_reason: GUEST_CANCEL_REASON, updated_at: '2026-12-20T05:35:00Z' };
    expect(moveChipText(row(b, { cancelledAt: '2026-12-20T05:34:00Z' }), clock)).toBe('Cancelled by customer · 11:19');
    expect(moveChipText(row(b), clock)).toBe('Cancelled by customer');
  });
  it('staff cancel / staff move / confirmed -> null (the chip is unchanged)', () => {
    expect(moveChipText(row({ status: 'Cancelled', cancellation_reason: 'Client request', moved_to_id: 'n1' }), clock)).toBe(null);
    expect(moveChipText(row({ status: 'Confirmed' }), clock)).toBe(null);
    expect(moveChipText(row(null), clock)).toBe(null);
  });
  it('statusChipFor shows it instead of "Cancelled by <whoever opened it>"', () => {
    const b = oldRow({ acknowledged_at: '2026-12-20T05:36:00Z', acknowledger: { full_name: 'Anita Admin' } });
    expect(statusChipFor(row(b, { movedAt: '2026-12-20T05:34:00Z' }), { userId: 'u1' })).toEqual({ kind: 'note', text: 'Moved by customer · 11:19' });
  });
  it('statusChipFor is unchanged for a staff cancel', () => {
    const b = { status: 'Cancelled', cancellation_reason: 'Client request', acknowledged_at: '2026-12-20T05:36:00Z', acknowledger: { full_name: 'Anita Admin' } };
    expect(statusChipFor(row(b), { userId: 'u1' }).text).toBe('Cancelled by Anita · 11:21');
  });
});

describe('AC1: the "Customer rescheduled" lines', () => {
  const item = { type: 'booking_rescheduled_by_guest', body: 'Alice Rai · Haircut · Sat 26 Dec, 4:00pm', booking: { date: '2026-12-26', start_time: '16:00:00' }, move: { from: { date: '2026-12-23', start_time: '10:00:00' } } };
  it('line 1 customer · service, line 2 old -> new', () =>
    expect(rescheduleLinesFor(item)).toEqual({ head: 'Alice Rai · Haircut', from: 'Wed 23 Dec 10:00am', to: 'Sat 26 Dec 4:00pm' }));
  it('several services stay on line 1', () =>
    expect(rescheduleLinesFor({ ...item, body: 'Alice Rai · Haircut, Colour · Sat 26 Dec, 4:00pm' }).head).toBe('Alice Rai · Haircut, Colour'));
  it('old row unknown (restricted login, failed read) -> null: the body shows as today', () => {
    expect(rescheduleLinesFor({ ...item, move: null })).toBe(null);
    expect(rescheduleLinesFor({ ...item, booking: null })).toBe(null);
  });
  it('other types -> null', () => expect(rescheduleLinesFor({ ...item, type: 'booking_cancelled_by_guest' })).toBe(null));
});

describe('R2/R3: the panel lines', () => {
  const from = { id: 'o1', booking_number: 'BK-20261223-0001', date: '2026-12-23', start_time: '10:00:00' };
  const to = { id: 'n2', booking_number: 'BK-20261228-0001', date: '2026-12-28', start_time: '14:00:00', created_at: '2026-12-20T06:10:00Z' };
  const arrivedAt = '2026-12-20T05:34:00Z';
  it('new booking: its own created_at + the from link', () => {
    const [m, ...rest] = movedLines({ from, to: null, arrivedAt });
    expect(rest).toEqual([]);
    expect(m.text).toBe('Moved by customer on Zennly · 20 Dec, 11:19am');
    expect(m.link).toEqual({ id: 'o1', label: 'from BK-20261223-0001', when: 'Wed 23 Dec, 10:00am' });
  });
  it('old booking: the NEW row created_at + the to link', () => {
    const [m] = movedLines({ from: null, to, arrivedAt: null });
    expect(m.text).toBe('Moved by customer on Zennly · 20 Dec, 11:55am');
    expect(m.link.label).toBe('to BK-20261228-0001');
  });
  it('moved twice: both, the second says "again"', () => {
    const [a, b] = movedLines({ from, to, arrivedAt });
    expect(a.link.label).toBe('from BK-20261223-0001');
    expect(b.text).toBe('Moved again by customer on Zennly · 20 Dec, 11:55am');
    expect(b.link.label).toBe('to BK-20261228-0001');
  });
  it('nothing moved -> no lines', () => expect(movedLines({ from: null, to: null })).toEqual([]));
});

describe('History rows', () => {
  const cancel = { id: 'a1', action_type: 'STATUS_CHANGE', old_data: { status: 'Pending' }, new_data: { status: 'Cancelled' }, changed_at: '2026-12-20T05:34:00Z', changed_by_name: 'System' };
  const other = { id: 'a0', action_type: 'STATUS_CHANGE', old_data: { status: 'Pending' }, new_data: { status: 'Confirmed' }, changed_at: '2026-12-19T05:00:00Z' };
  it('old booking: the Cancelled status row is reworded, actor Zennly (customer); others untouched', () => {
    const out = withMoveHistory([cancel, other], { away: true });
    expect(out[0]).toMatchObject({ id: 'a1', action_type: 'CUSTOMER_MOVE', changed_by_name: 'Zennly (customer)', changed_at: cancel.changed_at });
    expect(out[1]).toBe(other);
  });
  it('old booking without an audit row still gets one, at the move time', () =>
    expect(withMoveHistory([], { away: true, movedAt: '2026-12-20T05:34:00Z' })).toEqual([expect.objectContaining({ action_type: 'CUSTOMER_MOVE', changed_at: '2026-12-20T05:34:00Z' })]));
  it('new booking: one row at its own created_at', () =>
    expect(withMoveHistory([], { arrivedAt: '2026-12-20T05:34:00Z' })).toEqual([expect.objectContaining({ action_type: 'CUSTOMER_MOVE', changed_by_name: 'Zennly (customer)', changed_at: '2026-12-20T05:34:00Z' })]));
  it('never mutates, and a staff-cancelled booking passes through', () => {
    const rows = [cancel];
    withMoveHistory(rows, { away: true });
    expect(rows[0].action_type).toBe('STATUS_CHANGE');
    expect(withMoveHistory(rows, {})).toBe(rows);
  });
});
