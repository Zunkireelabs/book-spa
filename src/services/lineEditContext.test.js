import { describe, it, expect, vi, beforeEach } from 'vitest';

// ZNLY-637: the edit sheet's whole context is ONE rpc (get_line_edit_context, migration 495); fetchLineEditContext keeps its old shape.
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

import { fetchLineEditContext, prefetchLineEditContext } from './api';
import { emitWrite } from '../lib/writeBus';

const ctx = { found: true, tiered: true, booking: { id: 'b1', base_amount: 1500 }, lastEdit: null, comboItems: [{ id: 'c1' }], userIdOf: { t1: 'u9' } };
beforeEach(() => { calls.length = 0; emitWrite('/rest/v1/bookings', 'PATCH'); vi.spyOn(console, 'error').mockImplementation(() => {}); });

describe('fetchLineEditContext (ZNLY-637)', () => {
  it('is one rpc and returns { booking, lastEdit, comboItems, tiered, userIdOf } without the found flag', async () => {
    rpcResult = { data: ctx, error: null };
    const r = await fetchLineEditContext('b1');
    expect(calls).toEqual([{ fn: 'get_line_edit_context', args: { p_booking_id: 'b1' } }]);
    expect(r.error).toBeNull();
    expect(r.data).toEqual({ tiered: true, booking: ctx.booking, lastEdit: null, comboItems: ctx.comboItems, userIdOf: { t1: 'u9' } });
  });
  it('fills empty parts so the sheet never reads undefined', async () => {
    rpcResult = { data: { found: true, tiered: false, booking: { id: 'b2' } }, error: null };
    const { data } = await fetchLineEditContext('b2');
    expect(data.comboItems).toEqual([]); expect(data.userIdOf).toEqual({}); expect(data.lastEdit).toBeNull();
  });
  it('a warm-up and the tap share one request; a write drops it, so the sheet never opens on old money', async () => {
    rpcResult = { data: ctx, error: null };
    await prefetchLineEditContext('b3');
    await fetchLineEditContext('b3');
    expect(calls).toHaveLength(1);
    emitWrite('/rest/v1/rpc/edit_checkout_line', 'POST');
    await fetchLineEditContext('b3');
    expect(calls).toHaveLength(2);
  });
  it('a booking that is missing or not visible is a plain message, never SQL text, and is not kept', async () => {
    rpcResult = { data: { found: false }, error: null };
    const r = await fetchLineEditContext('nope');
    expect(r.data).toBeNull();
    expect(r.error.message).toBe('Could not open this service. Try again.');
    await fetchLineEditContext('nope');
    expect(calls).toHaveLength(2);
  });
  it('a database error is a plain message too', async () => {
    rpcResult = { data: null, error: { code: '42P01', message: 'relation "x" does not exist' } };
    const r = await fetchLineEditContext('b5');
    expect(r.data).toBeNull();
    expect(r.error.message).toBe('Could not open this service. Try again.');
  });
});
