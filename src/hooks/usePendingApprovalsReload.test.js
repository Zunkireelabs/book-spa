// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, cleanup } from '@testing-library/react';
import { usePendingApprovalsReload } from './usePendingApprovalsReload';

afterEach(() => { cleanup(); vi.useRealTimers(); });

const setHidden = (v) => Object.defineProperty(document, 'hidden', { configurable: true, get: () => v });

describe('usePendingApprovalsReload (ZNLY-556)', () => {
  it('loads once on mount and never on a timer', () => {
    vi.useFakeTimers();
    const load = vi.fn();
    renderHook(() => usePendingApprovalsReload(load));
    vi.advanceTimersByTime(5 * 60000);
    expect(load).toHaveBeenCalledTimes(1);
  });
  it('reloads on pending-approvals-changed and when a hidden tab is shown (fresh)', () => {
    const load = vi.fn();
    renderHook(() => usePendingApprovalsReload(load));
    window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
    expect(load).toHaveBeenCalledTimes(2);
    setHidden(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(load).toHaveBeenCalledTimes(2);
    setHidden(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(load).toHaveBeenLastCalledWith({ fresh: true });
  });
  it('stops listening on unmount', () => {
    const load = vi.fn();
    const { unmount } = renderHook(() => usePendingApprovalsReload(load));
    unmount();
    window.dispatchEvent(new CustomEvent('pending-approvals-changed'));
    expect(load).toHaveBeenCalledTimes(1);
  });
});
