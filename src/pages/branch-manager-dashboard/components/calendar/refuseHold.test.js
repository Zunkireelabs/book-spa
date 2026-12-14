import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRefuseHold } from './refuseHold';

afterEach(() => vi.useRealTimers());

describe('createRefuseHold (a held card that cannot be moved)', () => {
  it('fires once after the hold, even when the timer id is a plain number (the browser case)', () => {
    vi.useFakeTimers();
    const realSet = globalThis.setTimeout; // a browser returns a number: setting x on it used to throw
    globalThis.setTimeout = (fn, ms) => { realSet(fn, ms); return 7; };
    const fire = vi.fn();
    const h = createRefuseHold({ ms: 250 });
    expect(() => h.start(10, 10, fire)).not.toThrow();
    globalThis.setTimeout = realSet;
    vi.advanceTimersByTime(250);
    expect(fire).toHaveBeenCalledTimes(1);
  });
  it('a move beyond 8 px cancels it; a small wobble does not', () => {
    vi.useFakeTimers();
    const fire = vi.fn();
    const h = createRefuseHold({ ms: 250 });
    h.start(10, 10, fire); h.move(14, 12); vi.advanceTimersByTime(250);
    expect(fire).toHaveBeenCalledTimes(1);
    h.start(10, 10, fire); h.move(40, 10); vi.advanceTimersByTime(250);
    expect(fire).toHaveBeenCalledTimes(1);
  });
  it('release cancels it', () => {
    vi.useFakeTimers();
    const fire = vi.fn();
    const h = createRefuseHold({ ms: 250 });
    h.start(0, 0, fire); h.cancel(); vi.advanceTimersByTime(500);
    expect(fire).not.toHaveBeenCalled();
  });
});
