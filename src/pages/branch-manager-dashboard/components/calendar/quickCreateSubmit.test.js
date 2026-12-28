import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../services/api', () => ({
  createBooking: vi.fn(async () => ({ data: { id: 'new', booking_number: 'BK-1' }, error: null })),
  createBookingGroup: vi.fn(async () => ({ data: { bookings: [{ id: 'a', booking_number: 'BK-1' }, { id: 'b' }] }, error: null })),
  joinVisitOfBooking: vi.fn(),
  editCheckoutLine: vi.fn(async () => ({ data: {}, error: null })),
  updateCustomerProfileDetails: vi.fn(async () => ({ data: {}, error: null })),
  fillCustomerDateOfBirth: vi.fn(async () => ({ data: null, error: null })),
  updateBookingStatus: vi.fn(async () => ({ data: {}, error: null })),
}));
import { createBooking, createBookingGroup, joinVisitOfBooking, updateCustomerProfileDetails, fillCustomerDateOfBirth, updateBookingStatus, editCheckoutLine } from '../../../../services/api';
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

describe('birthday of a new customer', () => {
  it('is written to the profile after the booking is made', async () => {
    createBooking.mockResolvedValueOnce({ data: { id: 'new', customer_id: 'c1' }, error: null });
    await submitQuickCreate({ formData: { ...form, dateOfBirth: '1994-03-12' }, branchId: 'br', guard });
    expect(fillCustomerDateOfBirth).toHaveBeenCalledWith('c1', '1994-03-12');
    expect(updateCustomerProfileDetails).not.toHaveBeenCalled(); // a booking never uses the overwriting profile edit
  });
  it('no birthday picked: nothing is written; a failed write never fails the booking', async () => {
    await submitQuickCreate({ formData: form, branchId: 'br', guard });
    expect(fillCustomerDateOfBirth).not.toHaveBeenCalled();
    createBooking.mockResolvedValueOnce({ data: { id: 'new', customer_id: 'c1' }, error: null });
    fillCustomerDateOfBirth.mockRejectedValueOnce(new Error('x'));
    const r = await submitQuickCreate({ formData: { ...form, dateOfBirth: '1994-03-12' }, branchId: 'br', guard });
    expect(r.error).toBeUndefined();
  });
  it('group: each guest gets their own birthday', async () => {
    createBooking.mockResolvedValueOnce({ data: { id: 'a', customer_id: 'c1' }, error: null }).mockResolvedValueOnce({ data: { id: 'b', customer_id: 'c2' }, error: null });
    await submitQuickCreate({ formData: { ...form, mode: 'group', people: [{ serviceId: 's', customerName: 'A', dateOfBirth: '1990-01-02' }, { serviceId: 's', customerName: 'B' }] }, branchId: 'br', guard });
    expect(fillCustomerDateOfBirth.mock.calls).toEqual([['c1', '1990-01-02']]);
  });
});

describe('group booking: Same for all / Per guest, several services per guest', () => {
  const grp = (people) => ({ ...form, mode: 'group', people });
  it('Same for all: every guest shares the start time and one booking_group_id', async () => {
    createBooking.mockClear();
    const r = await submitQuickCreate({ formData: grp([{ serviceId: 's', customerName: 'A' }, { serviceId: 's', customerName: 'B' }]), branchId: 'br', guard });
    const calls = createBooking.mock.calls.map((c) => c[0]);
    expect(calls.map((c) => c.startTime)).toEqual(['10:00', '10:00']);
    expect(new Set(calls.map((c) => c.bookingGroupId)).size).toBe(1);
    expect(r.toast.msg).toMatch(/^2 bookings/);
  });
  it('Per guest: each guest keeps their own service', async () => {
    createBooking.mockClear();
    await submitQuickCreate({ formData: grp([{ serviceId: 's1', customerName: 'A' }, { serviceId: 's2', customerName: 'B' }]), branchId: 'br', guard });
    expect(createBooking.mock.calls.map((c) => c[0].serviceId)).toEqual(['s1', 's2']);
  });
  it('extra services: one more booking per service, back to back, in the same group, on the guest\'s own profile, with no staff', async () => {
    createBooking.mockClear();
    createBooking.mockResolvedValueOnce({ data: { id: 'a', customer_id: 'c1' }, error: null });
    const r = await submitQuickCreate({ formData: grp([{ serviceId: 's', customerName: 'A', therapistIds: ['t1'], extras: [{ serviceId: 'x', startTime: '11:00' }, { serviceId: 'y', startTime: '11:30' }] }, { serviceId: 's', customerName: 'B' }]), branchId: 'br', guard });
    const calls = createBooking.mock.calls.map((c) => c[0]);
    expect(calls.map((c) => [c.serviceId, c.startTime])).toEqual([['s', '10:00'], ['x', '11:00'], ['y', '11:30'], ['s', '10:00']]);
    expect(calls[1].knownCustomerId).toBe('c1');
    expect(calls[1].therapistIds).toBeNull();
    expect(new Set(calls.map((c) => c.bookingGroupId)).size).toBe(1);
    expect(r.toast.msg).toMatch(/^4 bookings/);
  });
  it('Per guest: each service keeps its own start and staff, and its changed price is saved with the reason', async () => {
    createBooking.mockClear();
    await submitQuickCreate({ formData: grp([{ serviceId: 's', customerName: 'A', startTime: '10:15', priceEdit: { price: 700, reason: 'Agreed price' }, extras: [{ serviceId: 'x', startTime: '11:15', therapistIds: ['t2'] }] }]), branchId: 'br', guard });
    expect(createBooking.mock.calls.map((c) => [c[0].startTime, c[0].therapistIds ?? null])).toEqual([['10:15', null], ['11:15', ['t2']]]);
    expect(editCheckoutLine.mock.calls).toEqual([[{ bookingId: 'new', price: 700, reason: 'Agreed price' }]]);
  });
  it('a refused extra service stops the group and says how many were already made', async () => {
    createBooking.mockClear();
    createBooking.mockResolvedValueOnce({ data: { id: 'a' }, error: null }).mockResolvedValueOnce({ data: null, error: { message: 'busy' } });
    const r = await submitQuickCreate({ formData: grp([{ serviceId: 's', customerName: 'A', extras: [{ serviceId: 'x', startTime: '11:00' }] }]), branchId: 'br', guard });
    expect(r.error).toMatch(/Failed for A.*1 booking already created/);
    expect(r.partial).toEqual({ created: 1, total: 1 });
  });
  it('an empty group is refused; a removed guest simply is not in people', async () => {
    expect((await submitQuickCreate({ formData: grp([]), branchId: 'br', guard })).error).toBeTruthy();
    createBooking.mockClear();
    await submitQuickCreate({ formData: grp([{ serviceId: 's', customerName: 'A' }, { serviceId: 's', customerName: 'C' }]), branchId: 'br', guard });
    expect(createBooking.mock.calls.map((c) => c[0].customerName)).toEqual(['A', 'C']);
  });
});

describe('combo save is one request (ZNLY-590)', () => {
  const comboForm = { ...form, comboAssignments: [
    { serviceId: 's1', componentId: 'c1', therapistId: 't1', roomId: null, durationMinutes: 60 },
    { serviceId: 's2', componentId: 'c2', therapistId: 't2', roomId: 'r2', durationMinutes: 30 },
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

describe('confirmation step OFF (migration 531): confirm right after create, never swallowed', () => {
  it('step ON (no flag): nothing is confirmed, exactly as stage', async () => {
    await submitQuickCreate({ formData: form, branchId: 'br', guard });
    expect(updateBookingStatus).not.toHaveBeenCalled();
  });
  it('step OFF + confirm ok: the new booking is confirmed through updateBookingStatus', async () => {
    const r = await submitQuickCreate({ formData: { ...form, confirmAfterCreate: true }, branchId: 'br', guard });
    expect(updateBookingStatus).toHaveBeenCalledWith({ bookingId: 'new', newStatus: 'Confirmed' });
    expect(r.error).toBeUndefined();
    expect(r.toast).toEqual({ msg: 'Booking created successfully' });
  });
  it('step OFF + confirm refused: booked, stays waiting, and the plain reason is shown (not swallowed)', async () => {
    updateBookingStatus.mockResolvedValueOnce({ data: null, error: { code: 'DAY_LOCKED', message: 'This day has been closed. No further modifications allowed.' } });
    const r = await submitQuickCreate({ formData: { ...form, confirmAfterCreate: true }, branchId: 'br', guard });
    expect(r.error).toBeUndefined(); // the booking exists: the panel closes, the caller toasts
    expect(r.bookingId).toBe('new');
    expect(r.toast.type).toBe('error');
    expect(r.toast.msg).toMatch(/Booked, but not confirmed/);
    expect(r.toast.msg).toMatch(/still waiting for confirmation/);
    expect(updateBookingStatus).toHaveBeenCalledTimes(1);
  });
});

describe('ZNLY-566: status follows the studio setting, for every kind of booking', () => {
  const kinds = {
    'one service': {},
    'several services': { multiServices: [{ id: 's1' }, { id: 's2' }] },
    group: { mode: 'group', people: [{ serviceId: 's', customerName: 'A' }, { serviceId: 's', customerName: 'B' }] },
  };
  for (const [name, extra] of Object.entries(kinds)) {
    it(`${name}: step ON leaves it Waiting, step OFF confirms all, and the panel gets a booking to open`, async () => {
      const on = await submitQuickCreate({ formData: { ...form, ...extra }, branchId: 'br', guard });
      expect(updateBookingStatus).not.toHaveBeenCalled();
      expect(on.bookingId).toBeTruthy();
      await submitQuickCreate({ formData: { ...form, ...extra, confirmAfterCreate: true }, branchId: 'br', guard });
      expect(updateBookingStatus).toHaveBeenCalledTimes(name === 'one service' ? 1 : 2);
    });
  }
  it('price AND confirm both refused: both are said', async () => {
    editCheckoutLine.mockResolvedValueOnce({ error: { code: 'X', message: 'no' } });
    updateBookingStatus.mockResolvedValueOnce({ error: { code: 'DAY_LOCKED', message: 'This day has been closed.' } });
    const r = await submitQuickCreate({ formData: { ...form, priceEdit: { price: 5, reason: 'r' }, confirmAfterCreate: true }, branchId: 'br', guard });
    expect(r.toast.msg).toMatch(/a price was not changed/);
    expect(r.toast.msg).toMatch(/Booked, but not confirmed/);
    expect(r.toast.type).toBe('error');
  });
});

describe('a price changed in the New booking form', () => {
  const priced = { ...form, priceEdit: { price: 800, reason: 'Regular customer' } };
  it('is saved through the shared price rule once the booking exists', async () => {
    const r = await submitQuickCreate({ formData: priced, branchId: 'br', guard });
    expect(editCheckoutLine).toHaveBeenCalledWith({ bookingId: 'new', price: 800, reason: 'Regular customer' });
    expect(r.toast.type).toBeUndefined();
  });
  it('several services: only the changed one is edited', async () => {
    await submitQuickCreate({ formData: { ...form, multiServices: [{ id: 's1' }, { id: 's2', priceEdit: { price: 5, reason: 'Upgrade' } }] }, branchId: 'br', guard });
    expect(editCheckoutLine.mock.calls).toEqual([[{ bookingId: 'b', price: 5, reason: 'Upgrade' }]]);
  });
  it('a refused price keeps the booking and says the price was not changed', async () => {
    editCheckoutLine.mockResolvedValueOnce({ data: null, error: { message: 'Ask a manager.' } });
    const r = await submitQuickCreate({ formData: priced, branchId: 'br', guard });
    expect(r.bookingId).toBe('new');
    expect(r.toast).toMatchObject({ type: 'error' });
    expect(r.toast.msg).toMatch(/^Booking created, but a price was not changed/);
  });
});
