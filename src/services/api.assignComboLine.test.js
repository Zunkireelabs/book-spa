import { describe, it, expect, beforeEach } from 'vitest';
import { vi } from 'vitest';

// ZNLY-791: assignComboLine is one assign_combo_line call; undefined keys are left out, null unassigns.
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

import { assignComboLine } from './api';

beforeEach(() => { calls.length = 0; });

describe('assignComboLine (ZNLY-791)', () => {
  it('null staff is sent as JSON null (unassign)', async () => {
    rpcResult = { data: { booking_id: 'b1', item_id: 'i' }, error: null };
    const r = await assignComboLine({ itemId: 'i', therapistId: null });
    expect(calls[0]).toEqual({ fn: 'assign_combo_line', args: { p_item_id: 'i', p_changes: { therapist_id: null }, p_override_reason: null } });
    expect(r).toEqual({ data: { bookingId: 'b1', itemId: 'i' }, error: null });
  });

  it('a time-only move sends start_time alone', async () => {
    rpcResult = { data: { booking_id: 'b1', item_id: 'i' }, error: null };
    await assignComboLine({ itemId: 'i', startTime: '11:00' });
    expect(calls[0].args.p_changes).toEqual({ start_time: '11:00' });
  });

  it('hands a refusal back with its code and plain words', async () => {
    rpcResult = { data: null, error: { code: 'P0006', message: 'BOOKING_PAID: This booking is already paid.' } };
    const r = await assignComboLine({ itemId: 'i', therapistId: 't1' });
    expect(r.data).toBeNull();
    expect(r.error.code).toBe('BOOKING_PAID');
  });

  it('an overlap refusal says the person is already booked', async () => {
    rpcResult = { data: null, error: { code: '23P01', message: 'conflicting key value violates exclusion constraint "x"' } };
    const r = await assignComboLine({ itemId: 'i', therapistId: 't1' });
    expect(r.error.code).toBe('THERAPIST_CONFLICT');
    expect(r.error.message).toMatch(/already booked/i);
  });
});
