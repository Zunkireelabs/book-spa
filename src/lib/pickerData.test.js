// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const api = vi.hoisted(() => { const ok = (data) => Promise.resolve({ data, error: null }); return ({
  fetchServices: vi.fn(),
  fetchCustomersLightweight: vi.fn(),
  fetchRecentCustomerIds: vi.fn(),
  fetchServiceStaffIndex: vi.fn(),
  fetchDiscountApprovers: vi.fn(),
  searchCustomers: vi.fn(),
  fetchServiceBookingCounts: vi.fn(() => ok([])),
  fetchServiceCategoryOrder: vi.fn(() => ok({})),
  fetchServiceMinTierPrices: vi.fn(() => ok({})),
  fetchServiceComboPrices: vi.fn(() => ok({})),
}); });
vi.mock('../services/api', () => api);
vi.mock('../contexts/AuthContext', () => ({ useOptionalAuth: () => ({ profile: { id: 'u1' } }) }));

import { preloadPicker, preloadPickers, peekPicker, clearPickerData, invalidateForWrite } from './pickerData';
import { invalidateSharedReads } from './sharedRead';
import { setRestrictedReads } from './restrictedReads';
import { emitWrite } from './writeBus';

const ok = (data) => Promise.resolve({ data, error: null });
const settle = async () => { await vi.advanceTimersByTimeAsync(200); };

beforeEach(() => {
  vi.useFakeTimers();
  clearPickerData(); setRestrictedReads(false);
  api.fetchServices.mockImplementation(() => ok([{ id: 's1' }]));
  api.fetchCustomersLightweight.mockImplementation(() => ok([{ id: 'c1' }]));
  api.fetchRecentCustomerIds.mockImplementation(() => ok(['c1']));
  api.fetchServiceStaffIndex.mockImplementation(() => ok({ s1: ['t1'] }));
});
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

describe('pickerData store', () => {
  it('approvers: one read per user (any branch, or none), refreshed by a users write', async () => {
    api.fetchDiscountApprovers.mockImplementation(() => ok([{ id: 'a1', fullName: 'A', role: 'manager' }]));
    preloadPicker('approvers', 'u1', 'b1'); await settle();
    preloadPicker('approvers', 'u1', 'b2'); preloadPicker('approvers', 'u1', null); await settle();
    expect(api.fetchDiscountApprovers).toHaveBeenCalledTimes(1);
    expect(peekPicker('approvers', 'u1', 'b9').data).toEqual([{ id: 'a1', fullName: 'A', role: 'manager' }]);
    emitWrite('http://x/rest/v1/users?id=eq.1', 'PATCH'); await settle();
    expect(api.fetchDiscountApprovers).toHaveBeenCalledTimes(2);
  });

  it('a HEAD / GET count on bookings (the sidebar badge) is not a write: recent customers stay fresh', async () => {
    preloadPicker('recent', 'u1', 'b1'); await settle();
    emitWrite('http://x/rest/v1/bookings?select=id&discount_status=eq.pending', 'HEAD'); await settle();
    emitWrite('http://x/rest/v1/bookings?select=id', 'GET'); await settle();
    preloadPicker('recent', 'u1', 'b1'); await settle();
    expect(api.fetchRecentCustomerIds).toHaveBeenCalledTimes(1);
    emitWrite('http://x/rest/v1/bookings', 'POST'); await settle();
    expect(api.fetchRecentCustomerIds).toHaveBeenCalledTimes(2);
  });

  it('reads once, then answers from memory (a second preload / open costs no request)', async () => {
    preloadPicker('services', 'u1', 'b1'); await settle();
    expect(peekPicker('services', 'u1', 'b1')).toEqual({ data: [{ id: 's1' }], complete: true });
    preloadPicker('services', 'u1', 'b1'); await settle();
    expect(api.fetchServices).toHaveBeenCalledTimes(1);
  });

  it('shares one in-flight read between two askers', async () => {
    preloadPicker('customers', 'u1', 'b1'); preloadPicker('customers', 'u1', 'b1'); await settle();
    expect(api.fetchCustomersLightweight).toHaveBeenCalledTimes(1);
  });

  it('refreshes in the background when old, and keeps showing the old list meanwhile', async () => {
    preloadPicker('services', 'u1', 'b1'); await settle();
    api.fetchServices.mockImplementation(() => new Promise((r) => setTimeout(() => r({ data: [{ id: 's2' }], error: null }), 100)));
    await vi.advanceTimersByTimeAsync(301000);
    preloadPicker('services', 'u1', 'b1');
    expect(peekPicker('services', 'u1', 'b1').data).toEqual([{ id: 's1' }]); // old list still there
    await vi.advanceTimersByTimeAsync(150);
    expect(peekPicker('services', 'u1', 'b1').data).toEqual([{ id: 's2' }]);
  });

  it('a failed read keeps the old data and caches nothing broken', async () => {
    preloadPicker('services', 'u1', 'b1'); await settle();
    api.fetchServices.mockImplementation(() => Promise.resolve({ data: null, error: new Error('down') }));
    await vi.advanceTimersByTimeAsync(301000);
    preloadPicker('services', 'u1', 'b1'); await settle();
    expect(peekPicker('services', 'u1', 'b1').data).toEqual([{ id: 's1' }]);
  });

  it('a customers write refreshes customers only; the next open already has the new row', async () => {
    preloadPickers('u1', 'b1'); await settle();
    api.fetchCustomersLightweight.mockImplementation(() => ok([{ id: 'c1' }, { id: 'c2' }]));
    emitWrite('http://x/rest/v1/customers?id=eq.1', 'PATCH'); await settle();
    expect(peekPicker('customers', 'u1', 'b1').data).toHaveLength(2);
    expect(api.fetchServices).toHaveBeenCalledTimes(1);
    expect(api.fetchServiceStaffIndex).toHaveBeenCalledTimes(1);
  });

  it('a services / staff write refreshes services and staff eligibility, not customers', async () => {
    preloadPickers('u1', 'b1'); await settle();
    emitWrite('http://x/rest/v1/services', 'POST'); await settle();
    expect(api.fetchServices).toHaveBeenCalledTimes(2);
    expect(api.fetchServiceStaffIndex).toHaveBeenCalledTimes(2);
    expect(api.fetchCustomersLightweight).toHaveBeenCalledTimes(1);
    emitWrite('http://x/rest/v1/therapists?id=eq.1', 'PATCH'); await settle();
    expect(api.fetchServiceStaffIndex).toHaveBeenCalledTimes(3);
  });

  it('an rpc write only marks lists stale: they refresh on the next read, never on their own', async () => {
    preloadPickers('u1', 'b1'); await settle();
    emitWrite('http://x/rest/v1/rpc/set_booking_status', 'POST'); await settle();
    expect(api.fetchServices).toHaveBeenCalledTimes(1);
    expect(api.fetchCustomersLightweight).toHaveBeenCalledTimes(1);
    expect(peekPicker('customers', 'u1', 'b1').data).toEqual([{ id: 'c1' }]); // old list still answers at once
    preloadPicker('customers', 'u1', 'b1'); await settle(); // a picker mounts
    expect(api.fetchCustomersLightweight).toHaveBeenCalledTimes(2);
  });

  it('20 unlisted rpc POSTs in a row cause 0 loader calls until a picker reads', async () => {
    preloadPickers('u1', 'b1'); await settle();
    const before = Object.values(api).reduce((n, f) => n + (f.mock?.calls.length || 0), 0);
    for (let i = 0; i < 20; i++) emitWrite(`http://x/rest/v1/rpc/some_new_read_${i}`, 'POST');
    emitWrite('http://x/functions/v1/some-fn', 'POST'); await settle();
    expect(Object.values(api).reduce((n, f) => n + (f.mock?.calls.length || 0), 0)).toBe(before);
    preloadPickers('u1', 'b1'); await settle(); // the next reads: one refresh each, then quiet
    emitWrite('http://x/rest/v1/rpc/some_new_read_x', 'POST'); await settle();
    expect(api.fetchCustomersLightweight).toHaveBeenCalledTimes(2);
  });

  it('a read rpc (a POST that only reads) never refreshes a list: no refresh loop', async () => {
    preloadPickers('u1', 'b1'); await settle();
    emitWrite('http://x/rest/v1/rpc/list_membership_status_for_org', 'POST');
    emitWrite('http://x/rest/v1/rpc/get_dashboard', 'POST');
    emitWrite('http://x/rest/v1/rpc/service_booking_counts', 'POST'); await settle();
    expect(api.fetchServices).toHaveBeenCalledTimes(1);
    expect(api.fetchCustomersLightweight).toHaveBeenCalledTimes(1);
  });

  it('a write that lands while a read is in flight triggers a second read (the first may predate it)', async () => {
    let n = 0;
    api.fetchServices.mockImplementation(() => new Promise((r) => setTimeout(() => r({ data: [{ id: `v${++n}` }], error: null }), 100)));
    preloadPicker('services', 'u1', 'b1');
    await vi.advanceTimersByTimeAsync(20);
    invalidateForWrite('http://x/rest/v1/services'); // a write finished meanwhile
    await vi.advanceTimersByTimeAsync(400);
    expect(api.fetchServices).toHaveBeenCalledTimes(2);
    expect(peekPicker('services', 'u1', 'b1').data).toEqual([{ id: 'v2' }]);
  });

  it('a loader that POSTs an unlisted rpc during its own read: 1 loader call, entry left stale, the next mount re-reads once (no loop)', async () => {
    api.fetchServices.mockImplementation(async () => { await new Promise((r) => setTimeout(r, 50)); emitWrite('http://x/rest/v1/rpc/unlisted_read', 'POST'); return { data: [{ id: 's1' }], error: null }; });
    preloadPicker('services', 'u1', 'b1'); await vi.advanceTimersByTimeAsync(2000);
    expect(api.fetchServices).toHaveBeenCalledTimes(1);
    expect(peekPicker('services', 'u1', 'b1').data).toEqual([{ id: 's1' }]);
    preloadPicker('services', 'u1', 'b1'); await vi.advanceTimersByTimeAsync(2000); // a picker mounts: stale -> one more read
    expect(api.fetchServices).toHaveBeenCalledTimes(2);
  });

  it('writes that cannot change a list (bookings aside for recent) leave it alone', async () => {
    preloadPickers('u1', 'b1'); await settle();
    emitWrite('http://x/rest/v1/payments', 'POST'); emitWrite('http://x/auth/v1/token', 'POST'); await settle();
    expect(api.fetchServices).toHaveBeenCalledTimes(1);
    expect(api.fetchCustomersLightweight).toHaveBeenCalledTimes(1);
    emitWrite('http://x/rest/v1/bookings', 'POST'); await settle();
    expect(api.fetchRecentCustomerIds).toHaveBeenCalledTimes(2);
    expect(api.fetchCustomersLightweight).toHaveBeenCalledTimes(1);
  });

  it('keeps lists apart per user, per branch and per safe-view flag', async () => {
    preloadPicker('services', 'u1', 'b1'); preloadPicker('services', 'u2', 'b1'); preloadPicker('services', 'u1', 'b2'); await settle();
    expect(api.fetchServices).toHaveBeenCalledTimes(3);
    setRestrictedReads(true);
    expect(peekPicker('services', 'u1', 'b1').data).toBe(null); // a restricted login never sees the unrestricted entry
    preloadPicker('services', 'u1', 'b1'); await settle();
    expect(api.fetchServices).toHaveBeenCalledTimes(4);
    expect(api.fetchServices).toHaveBeenLastCalledWith('b1');
  });

  it('the service picker extras (MOST BOOKED, categories, tiers) load with the services and refresh on a service write', async () => {
    preloadPickers('u1', 'b1'); await settle();
    expect(peekPicker('serviceExtras', 'u1', 'b1').data).toEqual({ counts: [], categoryOrder: {}, tiers: {}, combos: {} });
    emitWrite('http://x/rest/v1/service_categories', 'PATCH'); await settle();
    expect(api.fetchServiceCategoryOrder).toHaveBeenCalledTimes(2);
  });

  it('staff eligibility is per branch (ZNLY-490: one branch\'s rows, asked with that branch id)', async () => {
    preloadPicker('eligibility', 'u1', 'b1'); preloadPicker('eligibility', 'u1', 'b2'); await settle();
    expect(api.fetchServiceStaffIndex).toHaveBeenCalledTimes(2);
    expect(api.fetchServiceStaffIndex).toHaveBeenCalledWith('b1');
    expect(api.fetchServiceStaffIndex).toHaveBeenCalledWith('b2');
  });
  it('preloadPickers resolves when every list has landed', async () => {
    let done = false; preloadPickers('u1', 'b1').then(() => { done = true; }); await settle();
    expect(done).toBe(true);
  });

  it('sign-out / user change clears everything, and a read in flight at that moment is not published', async () => {
    preloadPickers('u1', 'b1'); await settle();
    invalidateSharedReads();
    expect(peekPicker('services', 'u1', 'b1').data).toBe(null);
    api.fetchServices.mockImplementation(() => new Promise((r) => setTimeout(() => r({ data: [{ id: 'old' }], error: null }), 100)));
    preloadPicker('services', 'u1', 'b1'); await vi.advanceTimersByTimeAsync(20);
    clearPickerData(); await vi.advanceTimersByTimeAsync(300);
    expect(peekPicker('services', 'u1', 'b1').data).toBe(null);
  });

  it('a long customer list paints page 1 first (complete=false), then the whole list', async () => {
    api.fetchCustomersLightweight.mockImplementation((b, { onPartial }) => new Promise((r) => {
      onPartial([{ id: 'p1' }]);
      setTimeout(() => r({ data: [{ id: 'p1' }, { id: 'p2' }], error: null }), 100);
    }));
    preloadPicker('customers', 'u1', 'b1'); await vi.advanceTimersByTimeAsync(10);
    expect(peekPicker('customers', 'u1', 'b1')).toEqual({ data: [{ id: 'p1' }], complete: false });
    await vi.advanceTimersByTimeAsync(150);
    expect(peekPicker('customers', 'u1', 'b1')).toEqual({ data: [{ id: 'p1' }, { id: 'p2' }], complete: true });
  });
});
