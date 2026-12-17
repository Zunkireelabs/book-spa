import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../services/api', () => ({
  createBooking: vi.fn(async () => ({ data: { id: 'new', booking_number: 'BK-1' }, error: null })),
  createBookingGroup: vi.fn(async () => ({ data: { bookings: [{ id: 'a', booking_number: 'BK-1' }, { id: 'b' }] }, error: null })),
  joinVisitOfBooking: vi.fn(),
}));
import { createBooking, createBookingGroup, joinVisitOfBooking } from '../../../../services/api';
import { visitUpdate } from '../../../../services/visitApi';
import { submitQuickCreate } from './quickCreateSubmit';
import { buildAddServiceSlot } from './addServiceSlot';

vi.mock('../../../../services/visitApi', () => ({ visitUpdate: vi.fn() }));

const guard = (fn) => fn(null);
const form = { bookingDate: '2026-11-24', bookingTime: '10:00', serviceId: 'svc', customerName: 'TEST 3a', customerPhone: '+9771', mode: 'individual' };
beforeEach(() => { vi.clearAllMocks(); });

describe('"+ Service" visit link (ZNLY-402)', () => {
  it('joins the source visit: createBooking gets the visitId', async () => {
    joinVisitOfBooking.mockResolvedValue({ data: 'v1', error: null });
    await submitQuickCreate({ formData: form, branchId: 'br', guard, joinVisitOfBookingId: 'src' });
    expect(joinVisitOfBooking).toHaveBeenCalledWith({ sourceBookingId: 'src', branchId: 'br', date: '2026-11-24' });
    expect(createBooking.mock.calls[0][0].visitId).toBe('v1');
  });
  it('OFF org (no visit returned): no visitId is sent', async () => {
    joinVisitOfBooking.mockResolvedValue({ data: null, error: null });
    await submitQuickCreate({ formData: form, branchId: 'br', guard, joinVisitOfBookingId: 'src' });
    expect(createBooking.mock.calls[0][0].visitId).toBeUndefined();
  });
  it('a normal new booking (no source) never touches visits', async () => {
    await submitQuickCreate({ formData: form, branchId: 'br', guard });
    expect(joinVisitOfBooking).not.toHaveBeenCalled();
    expect(createBooking.mock.calls[0][0].visitId).toBeUndefined();
  });
  it('a failed join stops: nothing is created unlinked', async () => {
    joinVisitOfBooking.mockResolvedValue({ data: null, error: { message: 'x' } });
    const r = await submitQuickCreate({ formData: form, branchId: 'br', guard, joinVisitOfBookingId: 'src' });
    expect(r.error).toBeTruthy();
    expect(createBooking).not.toHaveBeenCalled();
  });
  it('only "+ Service" carries the join id; Rebook does not', () => {
    const booking = { bookingId: 'src', date: '2026-11-24', endTime: '11:00', customerId: 'c' };
    expect(buildAddServiceSlot({ booking, mode: 'add-service' }).joinVisitOfBookingId).toBe('src');
    expect(buildAddServiceSlot({ booking, mode: 'rebook' }).joinVisitOfBookingId).toBeUndefined();
  });
});

describe('several services: override parity (ZNLY-402 3b)', () => {
  const multi = (extra = {}) => ({ ...form, multiServices: [{ id: 'a', startTime: '10:00' }, { id: 'b', startTime: '10:45', ...extra }] });
  // the real guard: run, and if the refusal is overridable ask for a reason and run again with it
  const askingGuard = (reason) => async (run) => { const first = await run(undefined); if (!first?.error?.overridable) return first; return { ...(await run(reason)), overrideReason: reason }; };

  it('no row needs an override: one create, no reason', async () => {
    await submitQuickCreate({ formData: multi(), branchId: 'br', guard });
    expect(createBookingGroup).toHaveBeenCalledTimes(1);
    expect(createBookingGroup.mock.calls[0][0].services.every((s) => s.overrideReason === undefined)).toBe(true);
  });
  it('a row needs an override: nothing is created until the reason is given, then only that row carries it', async () => {
    await submitQuickCreate({ formData: multi({ overrideNeeded: true, overrideNote: "Rojina K's shift ends at 20:00" }), branchId: 'br', guard: askingGuard('regular client') });
    expect(createBookingGroup).toHaveBeenCalledTimes(1);
    const rows = createBookingGroup.mock.calls[0][0].services;
    expect(rows[0].overrideReason).toBeUndefined();
    expect(rows[1].overrideReason).toBe('regular client');
  });
  it('ZNLY-436 numbering: with 2 services already booked the override reason names Service 4 (3 + 1)', async () => {
    const seen = [];
    const g = async (run) => { const r = await run(undefined); seen.push(r?.error?.message); return { ...r, error: { ...r.error, cancelled: true } }; };
    await submitQuickCreate({ formData: { ...multi({ overrideNeeded: true, overrideNote: 'x' }), serviceNumberOffset: 2 }, branchId: 'br', guard: g });
    expect(seen[0]).toBe('Service 4: x');
  });
  it('declining the reason creates nothing', async () => {
    const declining = async (run) => { const first = await run(undefined); return { ...first, error: { ...first.error, cancelled: true } }; };
    const r = await submitQuickCreate({ formData: multi({ overrideNeeded: true }), branchId: 'br', guard: declining });
    expect(createBookingGroup).not.toHaveBeenCalled();
    expect(r.error).toBeTruthy();
  });
});

import { refusedRow } from './quickCreateSubmit';
describe('refusedRow (Edit refusal -> the service card that failed)', () => {
  it('picks the block row with a reason; ignores change / keep rows', () => {
    const rows = [{ booking_id: 'a', verdict: 'keep', reason: 'Already started' }, { booking_id: 'b', verdict: 'change' }, { booking_id: 'c', verdict: 'block', reason: 'Rojina K is busy 11:30–12:00. Pick another staff.' }];
    expect(refusedRow(rows).booking_id).toBe('c');
  });
  it('falls back to warn, then to any non-change row with a reason; none -> null', () => {
    expect(refusedRow([{ booking_id: 'a', verdict: 'warn', reason: 'shift ends 8pm' }]).booking_id).toBe('a');
    expect(refusedRow([{ booking_id: 'a', verdict: 'change' }])).toBeNull();
    expect(refusedRow(undefined)).toBeNull();
  });
});

describe('Edit refusal wording (ZNLY-461)', () => {
  it('a refused room is said in plain words, not the raw database sentence', async () => {
    visitUpdate.mockResolvedValue({ data: null, error: { code: 'ROOM_AT_CAPACITY', message: 'Room is fully booked for this time range.', rows: [{ booking_id: 'a', verdict: 'block', reason: 'Room is fully booked for this time range.' }] } });
    const r = await submitQuickCreate({ formData: { ...form, edit: { visitKey: 'v', changes: {}, order: ['a'] } }, branchId: 'br', guard });
    expect(r.error).toBe('That room is fully booked at this time. Choose another time or room.');
    expect(r.row).toBe(0);
  });
});

describe('combo save is one request (ZNLY-590)', () => {
  const comboForm = { ...form, comboAssignments: [
    { serviceId: 's1', componentId: 'c1', defaultTiming: 'sequential', therapistId: 't1', roomId: null, durationMinutes: 60 },
    { serviceId: 's2', componentId: 'c2', defaultTiming: 'sequential', therapistId: 't2', roomId: 'r2', durationMinutes: 30 },
  ], roomId: 'r1' };
  it('sends the lines with the booking (back to back, ZNLY-791) and writes nothing else', async () => {
    const r = await submitQuickCreate({ formData: comboForm, branchId: 'br', guard });
    expect(createBooking).toHaveBeenCalledTimes(1);
    const items = createBooking.mock.calls[0][0].comboItems;
    expect(items.map((i) => [i.service_id, i.start_time, i.display_order])).toEqual([['s1', '10:00:00', 0], ['s2', '11:00:00', 1]]);
    expect(r.toast.msg).toBe('Booking created successfully');
  });
  it('a refused save returns the error (form stays filled) and no "booking created" toast', async () => {
    createBooking.mockResolvedValueOnce({ data: null, error: { code: 'COMBO_ROOM_FULL', message: 'Steps of this combo run at the same time and the room has too few places.' } });
    const r = await submitQuickCreate({ formData: comboForm, branchId: 'br', guard });
    expect(r.toast).toBeUndefined();
    expect(r.error).toMatch(/too few places/);
  });
  it('ZNLY-791: steps are sent back to back in the chosen order with no staff or room', async () => {
    await submitQuickCreate({ formData: { ...comboForm, comboAssignments: [
      { serviceId: 's2', componentId: 'c2', durationMinutes: 90 }, { serviceId: 's1', componentId: 'c1', durationMinutes: 60 }] }, branchId: 'br', guard });
    const items = createBooking.mock.calls[0][0].comboItems;
    expect(items.map((i) => [i.service_id, i.start_time, i.display_order, i.therapist_id, i.room_id])).toEqual([['s2', '10:00:00', 0, null, null], ['s1', '11:30:00', 1, null, null]]);
  });
  it('ZNLY-791: a combo that would run past midnight is refused with the plain message and nothing is created', async () => {
    const r = await submitQuickCreate({ formData: { ...comboForm, bookingTime: '23:00', comboAssignments: [
      { serviceId: 's1', componentId: 'c1', durationMinutes: 90 }, { serviceId: 's2', componentId: 'c2', durationMinutes: 90 }] }, branchId: 'br', guard });
    expect(createBooking).not.toHaveBeenCalled();
    expect(r.code).toBe('BOOKING_CROSSES_MIDNIGHT');
    expect(r.error).toMatch(/midnight.*earlier start time/i);
  });
  it('a plain booking sends no lines', async () => {
    await submitQuickCreate({ formData: form, branchId: 'br', guard });
    expect(createBooking.mock.calls[0][0].comboItems).toBeUndefined();
  });
});
