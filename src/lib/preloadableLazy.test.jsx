// @vitest-environment jsdom
import React, { Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { describe, it, expect, vi } from 'vitest';
import { preloadableLazy } from './preloadableLazy';

const render = (Page) => {
  const el = document.createElement('div');
  flushSync(() => createRoot(el).render(<Suspense fallback="loading"><Page /></Suspense>));
  return el;
};

describe('preloadableLazy', () => {
  it('renders at once, with no fallback, when the file is already there', async () => {
    const factory = vi.fn(async () => ({ default: () => 'page' }));
    const Page = preloadableLazy(factory);
    await Page.preload();
    expect(render(Page).textContent).toBe('page');
    expect(factory).toHaveBeenCalledTimes(1);
  });

  it('asks again after a failed download, and a failed preload never rejects', async () => {
    const factory = vi.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(undefined)
      .mockResolvedValue({ default: () => 'page' });
    const Page = preloadableLazy(factory);
    await Page.preload();
    await Page.preload();
    await Page.preload();
    expect(factory).toHaveBeenCalledTimes(3);
    expect(render(Page).textContent).toBe('page');
  });
});
