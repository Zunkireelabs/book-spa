// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, act, cleanup } from '@testing-library/react';

const api = vi.hoisted(() => ({
  fetchServices: vi.fn(), fetchCustomersLightweight: vi.fn(), fetchRecentCustomerIds: vi.fn(), fetchServiceStaffIndex: vi.fn(),
  fetchServiceBookingCounts: vi.fn(), fetchServiceCategoryOrder: vi.fn(), fetchServiceMinTierPrices: vi.fn(), searchCustomers: vi.fn(),
}));
vi.mock('../services/api', () => api);
vi.mock('../contexts/AuthContext', () => ({ useOptionalAuth: () => ({ profile: { id: 'u1' } }) }));
import { usePickerList, useServerCustomerSearch, clearPickerData, preloadPicker } from './pickerData';

// The installed testing-library has no renderHook: a tiny stand-in.
function renderHook(hook, { initialProps } = {}) {
  const result = { current: null };
  const C = (props) => { result.current = hook(props); return null; };
  const r = render(<C {...initialProps} />);
  return { result, rerender: (props) => r.rerender(<C {...props} />) };
}

beforeEach(() => { vi.useFakeTimers(); clearPickerData(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

describe('usePickerList', () => {
  it('data is null, then the list; a second screen using the same list needs no request and sees it at once', async () => {
    api.fetchServices.mockResolvedValue({ data: [{ id: 's1' }], error: null });
    const a = renderHook(() => usePickerList('services', 'b1'));
    expect(a.result.current).toEqual({ data: null, ready: false });
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(a.result.current).toEqual({ data: [{ id: 's1' }], ready: true });
    const b = renderHook(() => usePickerList('services', 'b1'));
    expect(b.result.current).toEqual({ data: [{ id: 's1' }], ready: true }); // first render, no wait
    expect(api.fetchServices).toHaveBeenCalledTimes(1);
  });

  it('shows page 1 as not ready while the rest of the customers load, then ready', async () => {
    api.fetchCustomersLightweight.mockImplementation((b, { onPartial }) => new Promise((r) => { onPartial([{ id: 'a' }]); setTimeout(() => r({ data: [{ id: 'a' }, { id: 'b' }], error: null }), 100); }));
    const h = renderHook(() => usePickerList('customers', 'b1'));
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(h.result.current).toEqual({ data: [{ id: 'a' }], ready: false });
    await act(async () => { await vi.advanceTimersByTimeAsync(150); });
    expect(h.result.current.ready).toBe(true);
    expect(h.result.current.data).toHaveLength(2);
  });

  it('enabled=false and no branch do not read', async () => {
    renderHook(() => usePickerList('customers', 'b1', false));
    renderHook(() => usePickerList('services', null));
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(api.fetchCustomersLightweight).not.toHaveBeenCalled();
    expect(api.fetchServices).not.toHaveBeenCalled();
  });
});

describe('useServerCustomerSearch (typing while the list is still loading)', () => {
  it('asks the server for 2+ letters when active, reports pending, then the rows; never when inactive', async () => {
    api.searchCustomers.mockResolvedValue({ data: [{ id: 'c1', full_name: 'Anita', phone: '1' }], error: null });
    const h = renderHook(({ q, on }) => useServerCustomerSearch('b1', q, on), { initialProps: { q: 'A', on: true } });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(api.searchCustomers).not.toHaveBeenCalled(); // one letter: nothing
    h.rerender({ q: 'Ani', on: true });
    expect(h.result.current.pending).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(api.searchCustomers).toHaveBeenCalledWith('b1', 'Ani', 8);
    expect(h.result.current).toEqual({ rows: [{ id: 'c1', full_name: 'Anita', phone: '1' }], pending: false });
    h.rerender({ q: 'Anit', on: false });
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(api.searchCustomers).toHaveBeenCalledTimes(1);
    expect(h.result.current.rows).toEqual([]);
  });
});
