import { describe, it, expect } from 'vitest';
import { wheelAxis, createWheelBurst, scrollGridBy, scrollGridTo, edgeSpeed, edgeAcceleration } from './scrollAxisLock';

describe('wheelAxis', () => {
  it('null for nothing', () => expect(wheelAxis(0, 0)).toBeNull());
  it('dominant axis with the same bias', () => { expect(wheelAxis(1, 10)).toBe('y'); expect(wheelAxis(10, 1)).toBe('x'); expect(wheelAxis(10, 10)).toBe('y'); });
});

describe('createWheelBurst', () => {
  it('lets a near-single-axis event through untouched (minor <= 30%)', () => {
    const b = createWheelBurst();
    expect(b.feed(0, 0, 30)).toEqual({ dx: 0, dy: 30, changed: false });
    expect(b.feed(16, 5, 30)).toEqual({ dx: 5, dy: 30, changed: false });
  });
  it('intercepts a clearly diagonal event and drops the minor axis', () => {
    const b = createWheelBurst();
    expect(b.feed(0, 15, 30)).toEqual({ dx: 0, dy: 30, changed: true });
    expect(b.axis).toBe('y');
  });
  it('keeps the locked axis for the whole burst', () => {
    const b = createWheelBurst();
    b.feed(0, 0, 30);
    expect(b.feed(10, 40, 20)).toEqual({ dx: 0, dy: 20, changed: true });
  });
  it('a quiet gap resets the lock so the next burst can go sideways', () => {
    const b = createWheelBurst();
    b.feed(0, 0, 20);
    expect(b.feed(500, 30, 12)).toEqual({ dx: 30, dy: 0, changed: true });
    expect(b.axis).toBe('x');
  });
});

describe('scrollGridBy / scrollGridTo (ZNLY-696: one element or two)', () => {
  const mk = () => { const calls = []; return { calls, scrollBy: (o) => calls.push(['by', o]), scrollTo: (o) => calls.push(['to', o]) }; };
  it('one element: one call with both axes', () => {
    const el = mk(); scrollGridBy(el, el, 5, 7, 'auto');
    expect(el.calls).toEqual([['by', { left: 5, top: 7, behavior: 'auto' }]]);
  });
  it('two elements: sideways to the outer, up/down to the inner, nothing for a zero', () => {
    const o = mk(); const i = mk(); scrollGridBy(o, i, 5, 0, 'auto'); scrollGridBy(o, i, 0, 9, 'auto');
    expect(o.calls).toEqual([['by', { left: 5, behavior: 'auto' }]]);
    expect(i.calls).toEqual([['by', { top: 9, behavior: 'auto' }]]);
  });
  it('scrollGridTo splits left / top the same way', () => {
    const o = mk(); const i = mk(); scrollGridTo(o, i, 3, 4, 'smooth');
    expect(o.calls).toEqual([['to', { left: 3, behavior: 'smooth' }]]);
    expect(i.calls).toEqual([['to', { top: 4, behavior: 'smooth' }]]);
  });
});

describe('edgeSpeed (the strips are a true 48 px of the visible times / staff area)', () => {
  it('is 0 in the middle and 48 px inside each edge', () => {
    expect(edgeSpeed(500, 100, 900, 2)).toBe(0);
    expect(edgeSpeed(148, 100, 900, 2)).toBe(0);   // exactly 48 px from the top edge: still outside
    expect(edgeSpeed(147, 100, 900, 2)).toBeLessThan(0);
    expect(edgeSpeed(853, 100, 900, 2)).toBeGreaterThan(0);
  });
  it('the top strip starts BELOW the sticky header (lo = scroller top + header height)', () => {
    const lo = 20 + 72; // scroller top + sticky header
    expect(edgeSpeed(lo + 10, lo, 800, 2)).toBeLessThan(0);
    expect(edgeSpeed(20 + 30, lo, 800, 2)).toBe(-2 / 5); // over the header itself: the strongest push up
  });
  it('rises towards the edge, capped at accel per 5 ms', () => {
    expect(Math.abs(edgeSpeed(124, 100, 900, 2))).toBeCloseTo(2 * 0.5 / 5);
    expect(edgeSpeed(0, 100, 900, 2)).toBe(-2 / 5);
    expect(edgeSpeed(2000, 100, 900, 2)).toBe(2 / 5);
  });
  it('an area narrower than two strips never scrolls', () => { expect(edgeSpeed(10, 0, 80, 2)).toBe(0); });
});

describe('edgeAcceleration', () => {
  it('keeps the edge speed under one column per 400 ms', () => {
    for (const colW of [100, 115, 130, 190, 400]) expect(edgeAcceleration(colW) * 80).toBeLessThanOrEqual(colW);
    expect(edgeAcceleration(400)).toBe(2);
    expect(edgeAcceleration(0)).toBe(2);
  });
});
