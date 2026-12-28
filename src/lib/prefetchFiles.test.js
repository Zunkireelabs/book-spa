// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { prefetchFiles } from './prefetchFiles';

const links = () => [...document.querySelectorAll('link[rel="modulepreload"]')];
beforeEach(() => {
  document.head.innerHTML = '<script type="module" src="/assets/entry.js"></script>';
  document.body.innerHTML = '<script type="application/json" id="prefetch-list">{"a":["entry.js","a.js"],"b":["b.js"]}</script>';
});

describe('prefetchFiles', () => {
  it('links only what the page does not have, and is true once they load', async () => {
    const done = prefetchFiles('a');
    expect(links().map((l) => l.getAttribute('href'))).toEqual(['/assets/a.js']);
    links()[0].onload();
    expect(await done).toBe(true);
  });

  it('a failed file is false, leaves no link, and is tried again next time', async () => {
    const first = prefetchFiles('b');
    links()[0].onerror();
    expect(await first).toBe(false);
    expect(links()).toHaveLength(0);
    prefetchFiles('b');
    expect(links()).toHaveLength(1);
  });

  it('an unknown key (dev, tests) does nothing', async () => {
    expect(await prefetchFiles('nope')).toBe(false);
  });
});
