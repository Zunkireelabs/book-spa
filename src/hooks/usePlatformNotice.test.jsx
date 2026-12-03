// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { render, waitFor, act, cleanup } from '@testing-library/react';
import usePlatformNotice from './usePlatformNotice';

const api = vi.hoisted(() => ({ listLiveNotices: vi.fn(), listMyDismissals: vi.fn(), dismissNotice: vi.fn(async () => {}) }));
vi.mock('services/noticesApi', () => api);

// This testing-library has no renderHook: a tiny component hands the hook's value out.
const renderHook = (fn) => { const result = { current: null }; const C = () => { result.current = fn(); return null; }; render(<C />); return { result }; };
const LIVE = { id: 'n1', tone: 'info', message: 'Hi', starts_at: '2000-01-01T00:00:00Z', ends_at: '2999-01-01T00:00:00Z', created_at: '2026-01-01T00:00:00Z' };

beforeEach(() => { cleanup(); vi.useFakeTimers(); Object.values(api).forEach((f) => f.mockClear()); delete window.requestIdleCallback; });
afterEach(() => vi.useRealTimers());
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(2100); });

describe('usePlatformNotice requests (ZNLY-454)', () => {
  it('waits for the page to settle before the first request', async () => {
    api.listLiveNotices.mockResolvedValue([]);
    renderHook(() => usePlatformNotice(true, 'u1'));
    expect(api.listLiveNotices).not.toHaveBeenCalled();
    await settle();
    expect(api.listLiveNotices).toHaveBeenCalledTimes(1);
  });
  it('an empty list makes no dismissals call', async () => {
    api.listLiveNotices.mockResolvedValue([]);
    const { result } = renderHook(() => usePlatformNotice(true, 'u1'));
    await settle();
    expect(api.listMyDismissals).not.toHaveBeenCalled();
    expect(result.current.notice).toBeNull();
  });
  it('a live notice: dismissals are read, and a dismissed one is skipped', async () => {
    api.listLiveNotices.mockResolvedValue([LIVE]);
    api.listMyDismissals.mockResolvedValue([{ notice_id: 'n1' }]);
    const { result } = renderHook(() => usePlatformNotice(true, 'u1'));
    await settle();
    await waitFor(() => expect(api.listMyDismissals).toHaveBeenCalledTimes(1));
    expect(result.current.notice).toBeNull();
  });
  it('shows an undismissed notice, and dismiss hides it at once and saves it', async () => {
    api.listLiveNotices.mockResolvedValue([LIVE]);
    api.listMyDismissals.mockResolvedValue([]);
    const { result } = renderHook(() => usePlatformNotice(true, 'u1'));
    await settle();
    expect(result.current.notice?.id).toBe('n1');
    act(() => result.current.dismiss('n1'));
    expect(result.current.notice).toBeNull();
    expect(api.dismissNotice).toHaveBeenCalledWith('n1', 'u1');
  });
  it('does nothing when disabled or signed out', async () => {
    renderHook(() => usePlatformNotice(false, 'u1'));
    renderHook(() => usePlatformNotice(true, undefined));
    await settle();
    expect(api.listLiveNotices).not.toHaveBeenCalled();
  });
});
