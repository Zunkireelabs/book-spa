// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

vi.mock('../services/api', () => ({
  fetchServicePriceForTherapist: vi.fn((sid, tid) => Promise.resolve({ data: sid === 'm' && tid === 't1' ? 1200 : 1500 })),
  fetchServiceComboComponents: vi.fn(() => Promise.resolve({ data: [
    { serviceId: 'p', service: { name: 'Pedicure', priceNpr: 2000 } }, { serviceId: 'm', service: { name: 'Manicure', priceNpr: 1500 } },
  ] })),
}));
const { useResolvedServicePricing } = await import('./useCustomerServicePricing');

const combo = (extra) => ({ id: 'c', name: 'Combo', is_combo: true, price_npr: 3200, effective_price_npr: 3200, min_price: 3200, max_price: 3500, ...extra });

describe('useResolvedServicePricing: combos (ZNLY-611)', () => {
  it('tiered combo, staff known: each step priced for that staff, summed, one line per step', async () => {
    const { result } = renderHook(() => useResolvedServicePricing([{ key: 'c', service: combo({ price_type: 'tiered' }), therapistId: 't1' }]));
    await waitFor(() => expect(result.current.perItem[0].steps).toHaveLength(2));
    await waitFor(() => expect(result.current.perItem[0].amount).toBe(2700));
    expect(result.current.perItem[0].steps.map((s) => s.amount)).toEqual([1500, 1200]);
    expect(result.current.totalLabel).toBe('NPR 2,700');
  });
  it('tiered combo, no staff: the range, never one number', () => {
    const { result } = renderHook(() => useResolvedServicePricing([{ key: 'c', service: combo({ price_type: 'tiered' }), therapistId: null }]));
    expect(result.current.perItem[0].amount).toBeNull();
    expect(result.current.totalLabel).toBe('NPR 3,200 - 3,500');
  });
  it('fixed combo: the server sum, steps at their own prices', async () => {
    const { result } = renderHook(() => useResolvedServicePricing([{ key: 'c', service: combo({ price_type: 'fixed', price_npr: 3500, effective_price_npr: 3500 }), therapistId: null }]));
    expect(result.current.perItem[0].amount).toBe(3500);
    await waitFor(() => expect(result.current.perItem[0].steps.map((s) => s.amount)).toEqual([2000, 1500]));
  });
});
