import { describe, it, expect, beforeEach, vi } from 'vitest';

// ZNLY-791: the tray reads plain bookings by "no therapist_id" AND combos by service, so a combo with a booking-level person but an open step is listed (the badge counts it).
const calls = [];
let plainRows; let comboRows;
const chain = (sel) => {
  const q = { sel, filters: [] };
  const api = {
    gte: () => api, lte: () => api, not: () => api, order: () => api, limit: () => api, in: () => api,
    is: (c, v) => { q.filters.push(['is', c, v]); return api; },
    eq: (c, v) => { q.filters.push(['eq', c, v]); return api; },
    then: (res, rej) => { calls.push(q); const comboQ = q.filters.some((f) => f[1] === 'service.is_combo'); return Promise.resolve({ data: comboQ ? comboRows : plainRows, error: null }).then(res, rej); },
  };
  return api;
};
vi.mock('../lib/supabase', () => ({
  supabase: {
    from: (t) => (t === 'bookings' ? { select: (s) => chain(s) } : { select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'u1', role: 'manager', org_id: 'o', can_view_customer_details: true, can_view_prices: true }, error: null }) }) }) }),
    auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' }, access_token: 't' } } }) },
  },
  default: {},
}));

import { fetchUnassignedBookings } from './api';

const open = (id, extra = {}) => ({ id, status: 'Confirmed', date: '2026-12-17', start_time: '10:00:00', service: { requires_therapist: true }, therapist_id: null, booking_therapists: [], booking_combo_items: [], ...extra });
beforeEach(() => { calls.length = 0; });

describe('fetchUnassignedBookings with combos (ZNLY-791)', () => {
  it('lists a combo that has a booking-level person but a step still needing staff, once, beside plain unassigned rows', async () => {
    plainRows = [open('p1', { start_time: '11:00:00' })];
    const legacyCombo = open('c1', { therapist_id: 't9', booking_combo_items: [{ id: 's1', therapist_id: null, service: { requires_therapist: true }, room: null }] });
    comboRows = [legacyCombo, open('c2', { therapist_id: 't9', booking_combo_items: [{ id: 's2', therapist_id: 't1', service: { requires_therapist: true }, room: null }] })];
    const r = await fetchUnassignedBookings({ branchId: 'b1', fromDate: '2026-12-17', toDate: '2026-12-24' });
    expect(r.error).toBeNull();
    expect(r.data.map((b) => b.id)).toEqual(['c1', 'p1']); // c2's steps are all staffed: not listed; c1 first by time
    expect(calls.some((q) => q.sel.includes('services!inner(') && q.filters.some((f) => f[1] === 'service.is_combo'))).toBe(true);
    expect(calls.some((q) => q.filters.some((f) => f[0] === 'is' && f[1] === 'therapist_id'))).toBe(true);
  });

  it('a combo that is also unassigned at booking level appears once', async () => {
    plainRows = [open('c1', { booking_combo_items: [{ id: 's1', therapist_id: null, service: { requires_therapist: true }, room: null }] })];
    comboRows = [...plainRows];
    const r = await fetchUnassignedBookings({ branchId: 'b1', fromDate: '2026-12-17', toDate: '2026-12-24' });
    expect(r.data.map((b) => b.id)).toEqual(['c1']);
  });
});
