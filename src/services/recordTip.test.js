import { describe, it, expect, vi, beforeEach } from 'vitest';

// ZNLY-513: checkout completes the booking before the tip is written, so a Completed (even closed-day) booking must take a tip.
let booking = {};
const inserted = [];
vi.mock('../lib/supabase', () => {
  const table = (t) => {
    const q = new Proxy({}, {
      get: (_, m) => {
        if (m === 'single') return async () => (t === 'bookings' ? { data: booking, error: null } : t === 'users' ? { data: { id: 'u1', role: 'manager' }, error: null } : { data: { id: 'tip1', amount: 100 }, error: null });
        if (m === 'insert') return (row) => { inserted.push(row); return q; };
        return () => q;
      },
    });
    return q;
  };
  return { supabase: { from: table, auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' }, access_token: 't' } } }) } }, default: {} };
});

import { recordTip } from './api';

beforeEach(() => { inserted.length = 0; });

describe('recordTip (ZNLY-513)', () => {
  it.each([['Confirmed', false], ['In-Progress', false], ['Completed', false], ['Completed', true]])('%s (locked: %s) takes the tip', async (status, is_locked) => {
    booking = { id: 'b1', status, is_locked };
    const r = await recordTip({ bookingId: 'b1', amount: 100, receivedBy: 'u2' });
    expect(r.error).toBeNull();
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({ booking_id: 'b1', amount: 100, received_by: 'u2' });
  });
  it.each(['Cancelled', 'No Show'])('%s is refused and nothing is written', async (status) => {
    booking = { id: 'b1', status, is_locked: false };
    const r = await recordTip({ bookingId: 'b1', amount: 100 });
    expect(r.error.code).toBe('BOOKING_IMMUTABLE');
    expect(inserted).toHaveLength(0);
  });
});
