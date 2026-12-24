import { describe, it, expect } from 'vitest';
import { loadDecoration } from './lazyDecoration';

describe('loadDecoration', () => {
  it('passes a loaded module through', async () => {
    const mod = { default: () => 'snow' };
    expect(await loadDecoration(() => Promise.resolve(mod))).toBe(mod);
  });
  it.each([
    ['rejects', () => Promise.reject(new Error('Failed to fetch dynamically imported module'))],
    ['resolves undefined (preload error swallowed)', () => Promise.resolve(undefined)],
  ])('renders nothing when the download %s', async (_, load) => {
    expect((await loadDecoration(load)).default()).toBeNull();
  });
});
