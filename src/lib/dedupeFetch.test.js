import { describe, it, expect, vi } from 'vitest';
import { dedupeFetch } from './dedupeFetch';

const make = () => {
  const calls = [];
  let release = [];
  const base = vi.fn((url, init) => { calls.push([String(url), init?.method || 'GET']); return new Promise((res) => release.push(() => res(new Response(JSON.stringify({ n: calls.length }))))); });
  const flush = () => { const r = release; release = []; r.forEach((f) => f()); };
  return { base, calls, flush };
};
const H = (o) => new Headers(o);

describe('dedupeFetch', () => {
  it('shares one request between concurrent identical GETs; each caller can read its own body', async () => {
    const { base, flush } = make();
    const f = dedupeFetch(base);
    const a = f('https://x/rest/v1/t?select=a', { headers: H({ authorization: 'Bearer 1' }) });
    const b = f('https://x/rest/v1/t?select=a', { headers: H({ authorization: 'Bearer 1' }) });
    flush();
    const [ra, rb] = await Promise.all([a, b]);
    expect(base).toHaveBeenCalledTimes(1);
    expect(await ra.json()).toEqual(await rb.json());
  });
  it('keeps requests apart when url, token or range differ', async () => {
    const { base } = make();
    const f = dedupeFetch(base);
    f('https://x/t?a=1', { headers: H({ authorization: 'A' }) });
    f('https://x/t?a=2', { headers: H({ authorization: 'A' }) });
    f('https://x/t?a=1', { headers: H({ authorization: 'B' }) });
    f('https://x/t?a=1', { headers: H({ authorization: 'A', range: '0-999' }) });
    expect(base).toHaveBeenCalledTimes(4);
  });
  it('keeps nothing after a request finishes', async () => {
    const { base, flush } = make();
    const f = dedupeFetch(base);
    const a = f('https://x/t', {}); flush(); await a;
    f('https://x/t', {});
    expect(base).toHaveBeenCalledTimes(2);
  });
  it('a write or RPC clears sharing: a read after it never joins a read from before it', async () => {
    const { base } = make();
    const f = dedupeFetch(base);
    f('https://x/t', {});
    f('https://x/rpc/do', { method: 'POST' });
    f('https://x/t', {});
    expect(base).toHaveBeenCalledTimes(3);
  });
  it('never shares a request that has an abort signal', () => {
    const { base } = make();
    const f = dedupeFetch(base);
    const c = new AbortController();
    f('https://x/t', { signal: c.signal }); f('https://x/t', { signal: c.signal });
    expect(base).toHaveBeenCalledTimes(2);
  });
  it('a failure reaches every caller and is not kept', async () => {
    let n = 0;
    const base = vi.fn(() => (++n === 1 ? Promise.reject(new Error('net')) : Promise.resolve(new Response('ok'))));
    const f = dedupeFetch(base);
    const a = f('https://x/t', {}), b = f('https://x/t', {});
    await expect(a).rejects.toThrow('net'); await expect(b).rejects.toThrow('net');
    expect(await (await f('https://x/t', {})).text()).toBe('ok');
    expect(base).toHaveBeenCalledTimes(2);
  });
  it('extraKey separates otherwise identical requests', () => {
    const { base } = make();
    let k = 'a';
    const f = dedupeFetch(base, { extraKey: () => k });
    f('https://x/t', {}); k = 'b'; f('https://x/t', {});
    expect(base).toHaveBeenCalledTimes(2);
  });
  it('tells onWrite (url + method) when a write finishes, never for a read (ZNLY-474)', async () => {
    const { base, flush } = make();
    const seen = [];
    const f = dedupeFetch(base, { onWrite: (u, m) => seen.push([u, m]) });
    const r = f('https://x/rest/v1/customers?id=eq.1', { method: 'PATCH' });
    const g = f('https://x/rest/v1/customers?select=a', { headers: H({}) });
    expect(seen).toEqual([]); // not before it finishes
    flush(); await Promise.all([r, g]);
    expect(seen).toEqual([['https://x/rest/v1/customers?id=eq.1', 'PATCH']]);
  });
});
