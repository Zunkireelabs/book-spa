import { describe, it, expect, vi, afterEach } from 'vitest';
import { readWithRetry } from './AuthContext';
import { ServiceUnavailableError } from '../lib/supabaseRetry';

const hang = () => new Promise(() => {}); // a request the gateway never answers

afterEach(() => vi.useRealTimers());

describe('readWithRetry (ZNLY-565)', () => {
  it('gives up a stalled request at 4 s and the retry answers', async () => {
    vi.useFakeTimers();
    const read = vi.fn().mockImplementationOnce(hang).mockResolvedValueOnce({ id: 'u1' });
    const p = readWithRetry(read);
    await vi.advanceTimersByTimeAsync(3999);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(p).resolves.toEqual({ id: 'u1' });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('stalls twice: the retry gets 8 s, unavailable (the Try again screen) at 12 s, not a third request', async () => {
    vi.useFakeTimers();
    const read = vi.fn(hang);
    const p = readWithRetry(read);
    let settled = false;
    const caught = p.catch((e) => { settled = true; return e; });
    await vi.advanceTimersByTimeAsync(11999);
    expect(settled).toBe(false); // a slow phone still has time at 8 s
    await vi.advanceTimersByTimeAsync(1);
    expect(await caught).toBeInstanceOf(ServiceUnavailableError);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('a late answer from the aborted first request does not win', async () => {
    vi.useFakeTimers();
    let lateResolve;
    const read = vi.fn()
      .mockImplementationOnce(() => new Promise((r) => { lateResolve = r; }))
      .mockImplementationOnce(() => new Promise((r) => setTimeout(() => r({ id: 'fresh' }), 500)));
    const p = readWithRetry(read);
    await vi.advanceTimersByTimeAsync(4100);
    lateResolve({ id: 'stale' });
    await vi.advanceTimersByTimeAsync(500);
    await expect(p).resolves.toEqual({ id: 'fresh' });
  });

  it('aborts the stalled request and does not retry a real answer', async () => {
    vi.useFakeTimers();
    let firstSignal;
    const read = vi.fn((signal) => { firstSignal ??= signal; return hang(); });
    readWithRetry(read).catch(() => {});
    await vi.advanceTimersByTimeAsync(4000);
    expect(firstSignal.aborted).toBe(true);

    const none = vi.fn().mockResolvedValue(null); // no profile row: final, the app sends the user to login as before
    await expect(readWithRetry(none)).resolves.toBeNull();
    expect(none).toHaveBeenCalledTimes(1);
  });
});
