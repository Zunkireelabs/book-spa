import { describe, it, expect } from 'vitest';
import { readRangeChunked, CAP } from './readRangeChunked';

// fake RPC: `perDay` rows per date, cut at CAP like PostgREST
const fake = (perDay, calls = []) => async (from, to) => {
  calls.push([from, to]);
  const rows = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86400000) for (let i = 0; i < perDay(new Date(t).toISOString().slice(0, 10)); i++) rows.push({ d: new Date(t).toISOString().slice(0, 10) });
  return { data: rows.slice(0, CAP), error: null };
};

describe('readRangeChunked', () => {
  it('splits the range into 14-day chunks', async () => {
    const calls = [];
    await readRangeChunked(fake(() => 1, calls), '2026-12-01', '2026-12-30', 14);
    expect(calls).toEqual([['2026-12-01', '2026-12-14'], ['2026-12-15', '2026-12-28'], ['2026-12-29', '2026-12-30']]);
  });
  it('merges every chunk in date order', async () => {
    const rows = await readRangeChunked(fake(() => 3), '2026-12-01', '2026-12-30');
    expect(rows).toHaveLength(90);
    expect(rows[0].d).toBe('2026-12-01');
    expect(rows[89].d).toBe('2026-12-30');
  });
  it('re-reads a cut chunk in halves until complete', async () => {
    // 100/day: a 14-day chunk is 1,400 rows (cut), each 7-day half is 700 (fine)
    const calls = [];
    const rows = await readRangeChunked(fake(() => 100, calls), '2026-12-01', '2026-12-14');
    expect(rows).toHaveLength(1400);
    expect(calls).toEqual([['2026-12-01', '2026-12-14'], ['2026-12-01', '2026-12-07'], ['2026-12-08', '2026-12-14']]);
  });
  it('throws when one day alone is cut', async () => {
    await expect(readRangeChunked(fake((d) => (d === '2026-12-05' ? 1200 : 1)), '2026-12-01', '2026-12-14')).rejects.toThrow(/2026-12-05/);
  });
  it('throws on an rpc error', async () => {
    await expect(readRangeChunked(async () => ({ data: null, error: new Error('x') }), '2026-12-01', '2026-12-02')).rejects.toThrow('x');
  });
});
