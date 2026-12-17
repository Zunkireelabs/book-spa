import { describe, it, expect, beforeEach, vi } from 'vitest';

// ZNLY-791: fetchComboSteps reads one booking's steps in display order; any other booking comes back as an empty list.
let result;
const calls = [];
vi.mock('../lib/supabase', () => {
  const chain = (name) => ({
    select: (cols) => { calls.push({ name, cols }); return chain(name); },
    eq: (col, val) => { calls.push({ eq: [col, val] }); return chain(name); },
    order: async (col, opts) => { calls.push({ order: [col, opts] }); return result; },
  });
  return { supabase: { from: (t) => chain(t) }, default: {} };
});

import { fetchComboSteps } from './api';

beforeEach(() => { calls.length = 0; });

describe('fetchComboSteps (ZNLY-791)', () => {
  it('reads booking_combo_items for the booking, ordered by display_order', async () => {
    result = { data: [{ id: 'i1' }, { id: 'i2' }], error: null };
    const r = await fetchComboSteps('b1');
    expect(calls[0].name).toBe('booking_combo_items');
    expect(calls[0].cols).toMatch(/service:services\(name, duration_minutes, requires_therapist\)/);
    expect(calls).toContainEqual({ eq: ['booking_id', 'b1'] });
    expect(calls).toContainEqual({ order: ['display_order', { ascending: true }] });
    expect(r).toEqual({ data: [{ id: 'i1' }, { id: 'i2' }], error: null });
  });

  it('a booking with no steps is an empty list, not null', async () => {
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
