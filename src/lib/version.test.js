import { describe, it, expect, vi } from 'vitest';
import { isNewer, isSnoozed, snooze, reloadOnce, SNOOZE_MS, RELOAD_GUARD_MS, fetchRemoteVersion } from './version';

const store = () => { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = v; } }; };
const broken = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); } };

describe('isNewer', () => {
  it('is false for same id, missing or bad data; true for a different id', () => {
    expect(isNewer({ id: 'a' }, { id: 'a' })).toBe(false);
    expect(isNewer({ id: 'a' }, { id: 'b' })).toBe(true);
    expect(isNewer({ id: 'a' }, null)).toBe(false);
    expect(isNewer({ id: 'a' }, { id: '' })).toBe(false);
    expect(isNewer({ id: 'a' }, {})).toBe(false);
  });
});

describe('snooze', () => {
  it('hides for 30 minutes then returns', () => {
    const s = store();
    expect(isSnoozed(1000, s)).toBe(false);
    snooze(1000, s);
    expect(isSnoozed(1000 + SNOOZE_MS - 1, s)).toBe(true);
    expect(isSnoozed(1000 + SNOOZE_MS, s)).toBe(false);
  });
  it('survives storage that throws', () => {
    expect(() => snooze(1, broken)).not.toThrow();
    expect(isSnoozed(1, broken)).toBe(false);
  });
});

describe('reloadOnce', () => {
  it('reloads the first time, not again within 5 minutes, again after', () => {
    const s = store(); const reload = vi.fn();
    expect(reloadOnce({ now: 1000, storage: s, reload })).toBe(true);
    expect(reloadOnce({ now: 1000 + RELOAD_GUARD_MS - 1, storage: s, reload })).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reloadOnce({ now: 1000 + RELOAD_GUARD_MS, storage: s, reload })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });
  it('never reloads when it cannot remember it did (no loop)', () => {
    const reload = vi.fn();
    expect(reloadOnce({ now: 1, storage: broken, reload })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('fetchRemoteVersion', () => {
  it('returns the json, and null on errors or bad shape', async () => {
    expect(await fetchRemoteVersion(async () => ({ ok: true, json: async () => ({ id: 'x', important: true }) }))).toEqual({ id: 'x', important: true });
    expect(await fetchRemoteVersion(async () => { throw new Error('offline'); })).toBeNull();
    expect(await fetchRemoteVersion(async () => ({ ok: false }))).toBeNull();
    expect(await fetchRemoteVersion(async () => ({ ok: true, json: async () => { throw new Error('html'); } }))).toBeNull();
  });
});
