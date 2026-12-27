import { describe, it, expect } from 'vitest';
import { rowTimes, bookingTotal, rowsIncompleteReason, toGroupServices, newRow, ownOverlaps, stackGuestStarts } from './multiServiceRows';

const svc = [
  { id: 'a', name: 'Manicure', duration_minutes: 45, price_npr: 1500 },
  { id: 'b', name: 'Brows', duration_minutes: 30, price_npr: 349 },
  { id: 'c', name: 'Lip', duration_minutes: 15, price_npr: 99, price_type: 'tiered' },
];
const first = svc[0];

describe('multi-service rows (ZNLY-402 3b)', () => {
  it('each row starts when the previous one ends, an edited start wins and later rows follow it', () => {
    const rows = [{ serviceId: 'b', start: '' }, { serviceId: 'c', start: '' }];
    expect(rowTimes(rows, svc, '10:00', 45).map((t) => [t.start, t.end])).toEqual([['10:45', '11:15'], ['11:15', '11:30']]);
    const edited = [{ serviceId: 'b', start: '12:00' }, { serviceId: 'c', start: '' }];
    expect(rowTimes(edited, svc, '10:00', 45).map((t) => [t.start, t.end])).toEqual([['12:00', '12:30'], ['12:30', '12:45']]);
  });
  it('a row waits past its own staff\'s booking; a row with no staff (or another staff) chains from the previous end', () => {
    const freeFrom = (id, from, dur) => (id === 'sami' && from < 11 * 60 + 30 && from + dur > 10 * 60 + 45 ? 11 * 60 + 30 : from); // Sami is booked 10:45-11:30
    const rows = [{ serviceId: 'b', therapistId: 'sami', start: '' }, { serviceId: 'c', therapistId: 'ram', start: '' }];
    expect(rowTimes(rows, svc, '10:00', 45, freeFrom).map((t) => [t.start, t.end])).toEqual([['11:30', '12:00'], ['12:00', '12:15']]);
  });
  it('a waiting row reports where it could start now (waitFrom); a row that is not pushed, or has a hand-set start, reports none', () => {
    const freeFrom = (id, from, dur) => (id === 'sami' && from < 11 * 60 + 30 && from + dur > 10 * 60 + 45 ? 11 * 60 + 30 : from);
    const rows = [{ serviceId: 'b', therapistId: 'sami', start: '' }, { serviceId: 'c', therapistId: 'ram', start: '' }, { serviceId: 'c', therapistId: 'sami', start: '12:30' }];
    expect(rowTimes(rows, svc, '10:00', 45, freeFrom).map((t) => t.waitFrom)).toEqual([10 * 60 + 45, null, null]);
  });
  it('the total is the sum of the lines; a tiered service makes it approximate', () => {
    expect(bookingTotal(first, [{ serviceId: 'b' }], svc)).toMatchObject({ total: 1849, approx: false, count: 2 });
    expect(bookingTotal(first, [{ serviceId: 'b' }, { serviceId: 'c' }], svc)).toMatchObject({ total: 1948, approx: true, count: 3 });
  });
  it('an empty row blocks Create with a plain reason naming the service number', () => {
    expect(rowsIncompleteReason([{ serviceId: 'b' }, { serviceId: '' }])).toBe('Pick a service for service 3');
    expect(rowsIncompleteReason([{ serviceId: 'b' }])).toBe('');
  });
  it('builds the createBookingGroup list: own start and staff per row', () => {
    const rows = [{ serviceId: 'b', therapistId: 't2', start: '' }];
    expect(toGroupServices({ first, firstStart: '10:00', firstTherapistIds: ['t1'], rows, services: svc })).toEqual([
      { id: 'a', name: 'Manicure', duration_minutes: 45, startTime: '10:00', therapistIds: ['t1'] },
      { id: 'b', name: 'Brows', duration_minutes: 30, startTime: '10:45', therapistIds: ['t2'] },
    ]);
  });
  it('new rows are empty and unique', () => {
    const a = newRow(); const b = newRow();
    expect(a.key).not.toBe(b.key);
    expect(a).toMatchObject({ serviceId: '', therapistId: '', start: '' });
  });
  it('the same person in two overlapping services of one booking is a problem on the later one', () => {
    const slots = [{ ids: ['t1'], startMin: 600, endMin: 645 }, { ids: ['t1'], startMin: 630, endMin: 660 }, { ids: ['t2'], startMin: 630, endMin: 660 }];
    expect(ownOverlaps(slots, () => 'Mira')).toEqual({ 1: 'Mira is already in service 1 at this time. Pick another time or someone else.' });
    expect(ownOverlaps([{ ids: ['t1'], startMin: 600, endMin: 645 }, { ids: ['t1'], startMin: 645, endMin: 660 }])).toEqual({});
  });
});

import { staffRowProblem } from './multiServiceRows';
describe('staffRowProblem (refusal vs the staff chip)', () => {
  const base = { refused: true, errorStaff: true, hasStaff: true, errorText: 'Rojina K is now busy 11:30–12:00. Pick another staff.' };
  it('a refusal about the card\'s staff replaces the Free chip', () => { expect(staffRowProblem(base)).toBe(base.errorText); });
  it('not about staff / not this card / no staff picked: the normal chip stays', () => {
    expect(staffRowProblem({ ...base, errorStaff: false })).toBe('');
    expect(staffRowProblem({ ...base, refused: false })).toBe('');
    expect(staffRowProblem({ ...base, hasStaff: false })).toBe('');
  });
  it('the live problem wins', () => { expect(staffRowProblem({ ...base, liveText: 'on leave' })).toBe('on leave'); });
});

describe('staffRowProblem with a staff name (group guests / combo steps)', () => {
  const base = { refused: true, errorStaff: true, hasStaff: true, errorText: 'Rojina K is now busy 11:30–12:00.' };
  it('only the picker whose person the refusal names shows it', () => {
    expect(staffRowProblem({ ...base, staffName: 'Rojina K' })).toBe(base.errorText);
    expect(staffRowProblem({ ...base, staffName: 'Jayanti R.' })).toBe('');
  });
});

describe('ZNLY-436 numbering offset', () => {
  it('rowsIncompleteReason continues after the services already booked', () => {
    expect(rowsIncompleteReason([{ serviceId: 'a' }, { serviceId: '' }])).toBe('Pick a service for service 3');
    expect(rowsIncompleteReason([{ serviceId: 'a' }, { serviceId: '' }], 2)).toBe('Pick a service for service 5');
  });
  it('ownOverlaps names the earlier service with the offset', () => {
    const slots = [{ ids: ['s'], startMin: 600, endMin: 660 }, { ids: ['s'], startMin: 630, endMin: 690 }];
    expect(ownOverlaps(slots, () => 'Rupa', 2)[1]).toBe('Rupa is already in service 3 at this time. Pick another time or someone else.');
  });
});

describe('hand-set prices', () => {
  const a = { id: 'a', name: 'A', duration_minutes: 10, effective_price_npr: 300 };
  const b = { id: 'b', name: 'B', duration_minutes: 20, effective_price_npr: 500 };
  it('bookingTotal uses a typed price over the list price, for the first service and for extra rows', () => {
    expect(bookingTotal(a, [{ serviceId: 'b', price: '450' }], [a, b], {}, '350').total).toBe(800);
    expect(bookingTotal(a, [{ serviceId: 'b', price: '' }], [a, b], {}, '').total).toBe(800);
  });
  it('toGroupServices carries a changed price and its reason, and nothing when it is empty', () => {
    const out = toGroupServices({ first: a, firstStart: '10:00', firstTherapistIds: [], firstPrice: { price: 350, reason: 'Upgrade' }, rows: [{ serviceId: 'b', therapistId: '', price: '' }], services: [a, b] });
    expect(out[0].priceEdit).toEqual({ price: 350, reason: 'Upgrade' });
    expect(out[1].priceEdit).toBeUndefined();
  });
});

describe('stackGuestStarts: one staff member for several people', () => {
  const at = (h) => h * 60;
  it('queues people who share a staff member, one after the other', () => {
    expect(stackGuestStarts([{ staffId: 't1', dur: 40 }, { staffId: 't1', dur: 20 }, { staffId: 't1', dur: 30 }], at(13) + 15, false)).toEqual([at(13) + 15, at(13) + 55, at(14) + 15]);
  });
  it('leaves different staff, no staff, a typed start and an allow-overlap shop alone', () => {
    const base = at(13);
    expect(stackGuestStarts([{ staffId: 't1', dur: 40 }, { staffId: 't2', dur: 40 }, { dur: 40 }], base, false)).toEqual([base, base, base]);
    expect(stackGuestStarts([{ staffId: 't1', dur: 40 }, { staffId: 't1', dur: 40, manual: base }], base, false)).toEqual([base, base]);
    expect(stackGuestStarts([{ staffId: 't1', dur: 40 }, { staffId: 't1', dur: 40 }], base, true)).toEqual([base, base]);
  });
  it('waits for the earlier person\'s extra services too', () => {
    const rowsAt = (i, start) => (i === 0 ? [{ staffId: 't1', start: start + 40, end: start + 70 }] : []);
    expect(stackGuestStarts([{ staffId: 't1', dur: 40 }, { staffId: 't1', dur: 20 }], at(13), false, rowsAt)).toEqual([at(13), at(13) + 70]);
  });
  it('also waits for the staff member\'s own bookings that day, then queues after it', () => {
    const free = (id, from, dur) => (id === 't1' && from < at(14) && from + dur > at(13) ? at(14) : from); // t1 is booked 13:00-14:00
    expect(stackGuestStarts([{ staffId: 't1', dur: 30 }, { staffId: 't1', dur: 30 }, { staffId: 't2', dur: 30 }], at(13), false, () => [], free)).toEqual([at(14), at(14) + 30, at(13)]);
  });
});
