import { describe, it, expect } from 'vitest';
import { lockReason, buildEditSlot, buildEditChanges } from './editBookingSlot';

const blockRow = (o) => ({ id: 'r', serviceId: 's', staffIds: ['t'], roomId: null, start: '11:30', minutes: 60, name: 'X', status: 'confirmed', paymentStatus: 'unpaid', paid: 0, final: 100, dead: false, ...o });
const booking = { bookingId: 'b1', visitId: 'v1', date: '2026-12-08', customerName: 'Watshala', customerId: 'c1', customerPhone: '+9779749871640', specialRequests: 'hi', startTime: '11:30', endTime: '12:30', status: 'confirmed', paymentStatus: 'unpaid', serviceId: 's', therapists: [{ id: 't' }] };

describe('editBookingSlot', () => {
  it('lock reasons', () => {
    expect(lockReason({ status: 'in-progress' })).toMatch(/Started/);
    expect(lockReason({ status: 'completed' })).toMatch(/Done/);
    expect(lockReason({ status: 'confirmed', paymentStatus: 'paid' })).toMatch(/Paid/);
    expect(lockReason({ status: 'pending', paymentStatus: 'unpaid' })).toBe('');
  });
  it('whole booking: live rows in time order, dead rows left out, locked first', () => {
    const slot = buildEditSlot({ booking, blockRows: [blockRow({ id: 'r2', start: '12:30' }), blockRow({ id: 'r1', status: 'in-progress' }), blockRow({ id: 'r3', dead: true, status: 'cancelled' })] });
    expect(slot.edit.rows.map((r) => r.bookingId)).toEqual(['r1', 'r2']);
    expect(slot.edit.rows[0].locked).toMatch(/Started/);
    expect(slot.edit.rows[1].locked).toBe('');
    expect(slot.edit.visitKey).toBe('v1');
    expect(slot.hour).toBe(11); expect(slot.minute).toBe(30);
    expect(slot.title).toBe('Edit booking · Watshala');
  });
  it('OFF org / no visit: one card from the booking itself, key = booking id', () => {
    const slot = buildEditSlot({ booking: { ...booking, visitId: null } });
    expect(slot.edit.rows).toHaveLength(1);
    expect(slot.edit.visitKey).toBe('b1');
    expect(slot.edit.rows[0].minutes).toBe(60);
  });
  it('changes: new service has null booking_id, removed rows listed', () => {
    const c = buildEditChanges({ date: '2026-12-08', specialRequests: '', rows: [{ bookingId: 'r1', serviceId: 's', therapistId: 't', roomId: '', start: '11:30' }, { bookingId: null, serviceId: 's2', therapistId: '', roomId: '', start: '12:30' }], removed: ['r9'] });
    expect(c.special_requests).toBeNull();
    expect(c.services[1]).toMatchObject({ booking_id: null, therapist_ids: [], remove: false });
    expect(c.services[2]).toMatchObject({ booking_id: 'r9', remove: true });
  });

  // ZNLY-782: a visit can span days; each existing row is sent with its OWN date.
  describe('buildEditChanges dates (ZNLY-782)', () => {
    const row = (id, date, extra = {}) => ({ bookingId: id, serviceId: 's', therapistId: 't', roomId: '', start: '10:00', date, ...extra });
    const dates = (c) => c.services.map((x) => x.date);
    const D0 = '2026-12-08'; const D1 = '2026-12-09'; const D2 = '2026-12-10';
    it.each([
      ['single-day, date unchanged', { date: D0, fromDate: D0, rows: [row('a', D0), row('b', D0)] }, [D0, D0]],
      ['multi-day, date unchanged: every row keeps its own day', { date: D0, fromDate: D0, rows: [row('a', D0), row('b', D1)] }, [D0, D1]],
      ['single-day, user moves D0 -> D2: all follow', { date: D2, fromDate: D0, rows: [row('a', D0), row('b', D0)] }, [D2, D2]],
      ['multi-day, user moves D0 -> D2: only the D0 row moves', { date: D2, fromDate: D0, rows: [row('a', D0), row('b', D1)] }, [D2, D1]],
      ['locked row on another day: sent with its own unchanged day', { date: D2, fromDate: D0, rows: [row('a', D0), row('b', D1, { locked: 'Paid – can\'t change' })] }, [D2, D1]],
      ['added service: no per-row date (server uses the top-level one)', { date: D2, fromDate: D0, rows: [row('a', D0), row(null, undefined)] }, [D2, undefined]],
      ['row with no known date: omitted, as before', { date: D0, fromDate: D0, rows: [row('a', '')] }, [undefined]],
      ['fromDate omitted: nothing moves', { date: D0, rows: [row('a', D0), row('b', D1)] }, [D0, D1]],
    ])('%s', (_n, input, want) => { expect(dates(buildEditChanges(input))).toEqual(want); });
    it('removed rows carry no date; top-level date stays the form date', () => {
      const c = buildEditChanges({ date: D2, fromDate: D0, rows: [row('a', D0)], removed: ['r9'] });
      expect(c.date).toBe(D2); expect(c.services[1]).toEqual({ booking_id: 'r9', remove: true, remove_reason: 'Removed in Edit booking' });
    });
    it('rows from the slot builder carry their own day', () => {
      const slot = buildEditSlot({ booking: { ...booking, date: D0 }, blockRows: [{ id: 'r1', serviceId: 's', staffIds: [], start: '10:00', minutes: 30, date: D1, status: 'confirmed' }] });
      expect(slot.edit.rows[0].date).toBe(D1);
      expect(buildEditSlot({ booking: { ...booking, visitId: null, date: D0 } }).edit.rows[0].date).toBe(D0);
    });
  });
});
