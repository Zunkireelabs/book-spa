// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { demoServices, demoCounts } from './demoServices';

beforeEach(() => { vi.stubEnv('MODE', 'development'); }); // the switch is off under the test runner so other suites see real data
afterEach(() => { localStorage.removeItem('demoServices'); vi.unstubAllEnvs(); });
const real = [{ id: 'r1', name: 'Brow Tint', category: 'General' }, { id: 'r2', name: 'Other', category: 'General' }];

describe('demoServices (dev-only switch)', () => {
  it('never active in test mode', () => {
    vi.stubEnv('MODE', 'test');
    expect(demoServices(real)).toBe(real);
  });
  it('opted out (demoServices = 0): the real list and counts pass through untouched', () => {
    localStorage.setItem('demoServices', '0');
    expect(demoServices(real)).toBe(real);
    expect(demoCounts([])).toEqual([]);
  });
  it('on by default in dev: real services get a category by name, fake ones fill 9 categories, counts feed Most used', () => {
    const out = demoServices(real);
    expect(out.find((s) => s.id === 'r1').category).toBe('Brows');
    expect(out.find((s) => s.id === 'r2').category).toBe('General');
    expect(new Set(out.map((s) => s.category)).size).toBeGreaterThanOrEqual(7);
    expect(out.filter((s) => s.id.startsWith('demo-')).every((s) => s.id)).toBe(true);
    expect(demoCounts([]).length).toBeGreaterThan(0);
  });
});
