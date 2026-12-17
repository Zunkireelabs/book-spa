import { describe, it, expect, beforeEach, vi } from 'vitest';

// ZNLY-791: fetchComboSteps reads one booking's steps through get_combo_steps (a DEFINER function, so a restricted login gets them too); any other booking is an empty list.
let result;
const calls = [];
vi.mock('../lib/supabase', () => ({
  supabase: { rpc: async (fn, args) => { calls.push({ fn, args }); return result; } },
  default: {},
}));

import { fetchComboSteps } from './api';

beforeEach(() => { calls.length = 0; });

describe('fetchComboSteps (ZNLY-791)', () => {
  it('calls get_combo_steps for the booking and returns its rows as they come', async () => {
    result = { data: [{ id: 'i1', service: { name: 'Face' } }, { id: 'i2' }], error: null };
    const r = await fetchComboSteps('b1');
    expect(calls).toEqual([{ fn: 'get_combo_steps', args: { p_booking_id: 'b1' } }]);
    expect(r).toEqual({ data: [{ id: 'i1', service: { name: 'Face' } }, { id: 'i2' }], error: null });
  });

  it('a booking with no steps (or one the caller may not open) is an empty list, not null', async () => {
    result = { data: [], error: null };
    expect(await fetchComboSteps('b2')).toEqual({ data: [], error: null });
    result = { data: null, error: null };
    expect(await fetchComboSteps('b2')).toEqual({ data: [], error: null });
  });

  it('a failed read comes back as an error', async () => {
    result = { data: null, error: { message: 'boom' } };
    const r = await fetchComboSteps('b3');
    expect(r.data).toBeNull();
    expect(r.error).toBeTruthy();
  });
});
