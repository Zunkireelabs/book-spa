import { describe, it, expect, vi, beforeEach } from 'vitest';

// ZNLY-618: assignTherapist is one RPC call; the database decides, the wrapper hands back plain words and the old error codes.
let rpcResult;
const calls = [];
vi.mock('../lib/supabase', () => ({
  supabase: {
    rpc: async (fn, args) => { calls.push({ fn, args }); return rpcResult; },
    auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' }, access_token: 't' } } }) },
    from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'u1', role: 'manager' }, error: null }) }) }) }),
  },
  default: {},
}));

import { assignTherapist } from './api';

beforeEach(() => { calls.length = 0; });

describe('assignTherapist (ZNLY-618)', () => {
  it('sends the whole change as one assign_booking_staff call', async () => {
    rpcResult = { data: { success: true, bookingId: 'b1', therapistIds: ['t1', 't2'], roomId: null }, error: null };
    const r = await assignTherapist({ bookingId: 'b1', therapistIds: ['t1', '', 't2'], roomId: null, companionName: '  Sam ', overrideReason: ' because ' });
    expect(calls).toHaveLength(1);
    expect(calls[0].fn).toBe('assign_booking_staff');
    expect(calls[0].args).toMatchObject({
      p_booking_id: 'b1', p_therapist_ids: ['t1', 't2'], p_set_room: true, p_room_id: null,
      p_set_companion_name: true, p_companion_name: 'Sam', p_set_companion_phone: false, p_override_reason: 'because',
    });
    expect(r).toEqual({ data: rpcResult.data, error: null });
  });

  it('leaves the room and companion alone when they are not passed', async () => {
    rpcResult = { data: { success: true }, error: null };
    await assignTherapist({ bookingId: 'b1', therapistIds: 't1' });
    expect(calls[0].args).toMatchObject({ p_therapist_ids: ['t1'], p_set_room: false, p_set_companion_name: false, p_set_companion_phone: false, p_override_reason: null });
  });

  it('hands a refusal back with its code and plain words', async () => {
    rpcResult = { data: null, error: { code: 'P0001', message: 'DAY_LOCKED: This day has been closed. No further modifications allowed.' } };
    const r = await assignTherapist({ bookingId: 'b1', therapistIds: ['t1'] });
    expect(r.data).toBeNull();
    expect(r.error.code).toBe('DAY_LOCKED');
    expect(r.error.message).toMatch(/closed/i);
  });

  it('an overlap refusal says the person is already booked', async () => {
    rpcResult = { data: null, error: { code: '23P01', message: 'conflicting key value violates exclusion constraint "x"' } };
    const r = await assignTherapist({ bookingId: 'b1', therapistIds: ['t1'] });
    expect(r.error.code).toBe('THERAPIST_CONFLICT');
    expect(r.error.message).toMatch(/already booked/i);
    expect(r.error.message).not.toMatch(/constraint/i);
  });

  it('ZNLY-666 (migration 504): sends what the client saw as p_expected; none = null (old callers unchanged)', async () => {
    rpcResult = { data: { success: true }, error: null };
    await assignTherapist({ bookingId: 'b1', therapistIds: ['t1'] });
    expect(calls[0].args.p_expected).toBeNull();
    await assignTherapist({ bookingId: 'b1', therapistIds: ['t1'], seen: { date: '2026-12-12', start_time: '09:00:00', therapist_id: null, extra: 'x' } });
    expect(calls[1].args.p_expected).toEqual({ date: '2026-12-12', start_time: '09:00:00', therapist_id: null });
  });

  it('ZNLY-704 (migration 509): staff_ids rides along in p_expected when the client knows the people; absent otherwise', async () => {
    rpcResult = { data: { success: true }, error: null };
    await assignTherapist({ bookingId: 'b1', therapistIds: ['t1', 't3'], seen: { date: '2026-12-12', staff_ids: ['t1', 't2'] } });
    expect(calls[0].args.p_expected).toEqual({ date: '2026-12-12', staff_ids: ['t1', 't2'] });
    await assignTherapist({ bookingId: 'b1', therapistIds: ['t1'], seen: { date: '2026-12-12' } });
    expect(calls[1].args.p_expected).toEqual({ date: '2026-12-12' });
  });

  it('ZNLY-666: a stale booking is refused with the same friendly error as the other move paths (no raw text)', async () => {
    rpcResult = { data: null, error: { code: 'P0001', message: 'BOOKING_CHANGED: This booking just changed. Move it again.' } };
    const r = await assignTherapist({ bookingId: 'b1', therapistIds: ['t1'], seen: { date: '2026-12-12' } });
    expect(r.data).toBeNull();
    expect(r.error).toEqual({ code: 'BOOKING_CHANGED', message: 'This booking just changed. Move it again.' });
  });

  it('ZNLY-666 scope cut: assignTherapist is people only, it never sends a date or start (even if a caller passes one)', async () => {
    rpcResult = { data: { success: true }, error: null };
    await assignTherapist({ bookingId: 'b1', therapistIds: ['t1'], newDate: '2026-12-13', newStartTime: '14:00:00' });
    expect(calls[0].args).not.toHaveProperty('p_new_date');
    expect(calls[0].args).not.toHaveProperty('p_new_start');
  });
});
