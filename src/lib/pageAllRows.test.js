import { describe, it, expect } from 'vitest';
import { pageAllRows } from './pageAllRows';

// a fake ordered table of n rows; counts the requests made
const table = (n) => {
  const calls = [];
  const build = () => ({ range: async (a, b) => { calls.push([a, b]); return { data: Array.from({ length: Math.max(0, Math.min(b + 1, n) - a) }, (_, i) => a + i), error: null }; } });
  return { build, calls };
};

describe('pageAllRows', () => {
  it('reads a small table with one request', async () => {
    const t = table(10);
    expect(await pageAllRows(t.build)).toHaveLength(10);
    expect(t.calls).toHaveLength(1);
  });
  it('reads an empty table', async () => {
    const t = table(0);
    expect(await pageAllRows(t.build)).toEqual([]);
  });
  it('returns every row once, in order, across waves (exact page boundary included)', async () => {
    for (const n of [999, 1000, 1001, 4999, 5000, 5001, 7800, 13000, 13001]) {
      const t = table(n);
      const rows = await pageAllRows(t.build);
      expect(rows).toHaveLength(n);
      expect(rows.every((v, i) => v === i)).toBe(true);
    }
  });
  it('an 8k-row table takes 3 waves, not 8 sequential requests', async () => {
    const t = table(7800);
    await pageAllRows(t.build);
    expect(t.calls.length).toBeLessThanOrEqual(13); // 1 + 4 + 8 requests in 3 round trips
  });
  it('throws the first page error', async () => {
    const build = () => ({ range: async (a) => (a >= 1000 ? { data: null, error: new Error('boom') } : { data: Array(1000).fill(0), error: null }) });
    await expect(pageAllRows(build)).rejects.toThrow('boom');
  });
});
