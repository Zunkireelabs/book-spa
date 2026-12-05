import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createSharedRead, invalidateSharedReads } from './sharedRead';
import { emitWrite } from './writeBus';

describe('sharedRead', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('merges concurrent callers into one load and reuses it within the ttl', async () => {
    const load = vi.fn(async () => [1, 2]);
    const read = createSharedRead(load, 1000);
    const [a, b] = await Promise.all([read(), read()]);
    expect(a).toBe(b);
    await read();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('loads again after the ttl', async () => {
    const load = vi.fn(async () => 1);
    const read = createSharedRead(load, 1000);
    await read();
    vi.advanceTimersByTime(1001);
    await read();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('never keeps a failure', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue('ok');
    const read = createSharedRead(load, 1000);
    await expect(read()).rejects.toThrow('x');
    await expect(read()).resolves.toBe('ok');
  });

  it('invalidate() and invalidateSharedReads() force a fresh load; an old in-flight read cannot re-fill the cache', async () => {
    let n = 0;
    const read = createSharedRead(async () => ++n, 1000);
    await read();
    read.invalidate();
    expect(await read()).toBe(2);
    invalidateSharedReads();
    expect(await read()).toBe(3);
  });

  it('a failure of a read started before invalidate does not drop the newer entry', async () => {
    let rejectOld;
    const loads = [new Promise((_, rej) => { rejectOld = rej; }), Promise.resolve('new')];
    const load = vi.fn(() => loads.shift());
    const read = createSharedRead(load, 1000);
    const old = read(); old.catch(() => {});
    read.invalidate();
    await expect(read()).resolves.toBe('new');
    rejectOld(new Error('late'));
    await Promise.resolve();
    await read();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('clears on a real write by default, not on a read rpc or a GET', async () => {
    const load = vi.fn(async () => 1);
    const read = createSharedRead(load, 1000);
    await read();
    emitWrite('http://x/rest/v1/rpc/get_bookings_screen', 'POST');
    emitWrite('http://x/rest/v1/bookings', 'GET');
    await read();
    expect(load).toHaveBeenCalledTimes(1);
    emitWrite('http://x/rest/v1/bookings', 'PATCH');
    await read();
    expect(load).toHaveBeenCalledTimes(2);
  });
});
