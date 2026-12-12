import { describe, it, expect } from 'vitest';
import { pickTouchAxis, wheelAxis, createWheelBurst, snapTarget, coastTarget, touchSwipeHandlers, edgeSpeed, edgeAcceleration } from './scrollAxisLock';

describe('pickTouchAxis', () => {
  it('waits below the threshold', () => { expect(pickTouchAxis(5, 3)).toBeNull(); expect(pickTouchAxis(0, 7)).toBeNull(); });
  it('picks vertical for a vertical swipe', () => { expect(pickTouchAxis(2, 20)).toBe('y'); });
  it('picks horizontal for a clearly horizontal swipe', () => { expect(pickTouchAxis(30, 5)).toBe('x'); });
  it('is biased towards vertical on a diagonal', () => {
    expect(pickTouchAxis(20, 20)).toBe('y');
    expect(pickTouchAxis(23, 20)).toBe('y');
    expect(pickTouchAxis(25, 20)).toBe('x');
  });
  it('threshold is inclusive', () => { expect(pickTouchAxis(8, 0)).toBe('x'); });
});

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

describe('snapTarget', () => {
  const base = { colW: 100, max: 500 };
  it('settles on the nearest column when slow', () => {
    expect(snapTarget({ ...base, left: 140, velocity: 0.1 })).toBe(100);
    expect(snapTarget({ ...base, left: 160, velocity: -0.1 })).toBe(200);
  });
  it('a quick flick moves on to the next column in that direction', () => {
    expect(snapTarget({ ...base, left: 120, velocity: 0.5 })).toBe(200);
    expect(snapTarget({ ...base, left: 180, velocity: -0.5 })).toBe(100);
  });
  it('a flick exactly on a column stays there', () => {
    expect(snapTarget({ ...base, left: 200, velocity: 0.5 })).toBe(200);
  });
  it('clamps to the scroll range', () => {
    expect(snapTarget({ ...base, left: 490, velocity: 0.6 })).toBe(500);
    expect(snapTarget({ ...base, left: 20, velocity: -0.6 })).toBe(0);
    expect(snapTarget({ ...base, left: 330, velocity: 0 })).toBe(300);
  });
});

describe('coastTarget', () => {
  it('coasts in the direction of travel and clamps', () => {
    expect(coastTarget({ left: 100, velocity: 1, max: 1000, ms: 200 })).toBe(300);
    expect(coastTarget({ left: 100, velocity: -1, max: 1000, ms: 200 })).toBe(0);
    expect(coastTarget({ left: 900, velocity: 2, max: 1000, ms: 200 })).toBe(1000);
  });
});

describe('touchSwipeHandlers (ZNLY-666 R5: the swipe yields to a picked card)', () => {
  const make = (card) => {
    const el = { scrollLeft: 100, scrollWidth: 2000, clientWidth: 400, closest: () => null, addEventListener() {}, removeEventListener() {} };
    const st = { touching: false, x0: 0, y0: 0, sl: 0, axis: null, dragging: false, multi: false, lastLeft: 0, lastT: 0, v: 0, raf: null };
    const calls = [];
    const h = touchSwipeHandlers({ el, st, isCardActive: () => card.on, getCfg: () => ({ phoneDay: true, colW: 100 }), animateTo: (t) => calls.push(t), cancelAnim: () => calls.push('cancel'), maxLeft: () => 1600 });
    const t = (x, y, ts) => ({ touches: [{ clientX: x, clientY: y }], timeStamp: ts });
    return { el, st, h, calls, t };
  };
  it('no card: a sideways swipe scrolls and snaps as before', () => {
    const { el, h, calls, t } = make({ on: false });
    h.onStart(t(200, 100, 0)); h.onMove(t(120, 100, 16)); h.onMove(t(60, 100, 32));
    expect(el.scrollLeft).toBe(240);
    h.onEnd({ touches: [], timeStamp: 400 });
    expect(calls.filter((c) => typeof c === 'number')).toEqual([200]);
  });
  it('card picked: no scrollLeft change, no snap', () => {
    const { el, h, calls, t } = make({ on: true });
    h.onStart(t(200, 100, 0)); h.onMove(t(120, 100, 16)); h.onMove(t(60, 100, 32));
    expect(el.scrollLeft).toBe(100);
    h.onEnd({ touches: [], timeStamp: 400 });
    expect(calls.filter((c) => typeof c === 'number')).toEqual([]);
  });
  it('card picked mid-swipe: the swipe ends at once, no snap afterwards', () => {
    const card = { on: false };
    const { el, st, h, calls, t } = make(card);
    h.onStart(t(200, 100, 0)); h.onMove(t(120, 100, 16));
    expect(st.dragging).toBe(true);
    card.on = true; h.cancel();
    h.onMove(t(40, 100, 32)); h.onEnd({ touches: [], timeStamp: 400 });
    expect(el.scrollLeft).toBe(180);
    expect(calls.filter((c) => typeof c === 'number')).toEqual([]);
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
