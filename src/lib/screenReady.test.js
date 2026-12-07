import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRum, SCREEN_READY, hasOwnReady, QUIET_MS } from './rum';

// ZNLY-515: each screen's own "main content is drawn with data" signal. For every screen: the states a real load goes through
// (skeleton, still loading, data, a later refresh) -> screen_ready fires ONCE, on the data state, never on the skeleton, basis screen_flag.
const LOADS = {
  calendar: [{ data: null, error: null }, { data: null, error: null }, { data: { bookings: [] }, error: null }, { data: { bookings: [1] }, error: null }],
  dashboard: [{ data: null, error: false }, { data: null, error: false }, { data: { pulse: {} }, error: false }, { data: { pulse: { bookings: 1 } }, error: false }],
  customers: [{ loading: true }, { loading: true }, { loading: false }, { loading: false }],
  staff_profile: [{ loading: true, record: null, error: null }, { loading: true, record: null, error: null }, { loading: false, record: { id: 't' }, error: null }, { loading: false, record: { id: 't' }, error: null }],
  customer_profile: [{ loading: true, data: null, error: null }, { loading: true, data: null, error: null }, { loading: false, data: { id: 'c' }, error: null }, { loading: false, data: { id: 'c' }, error: null }],
};
const DATA_STEP = 2;

describe('screen ready signals (ZNLY-515)', () => {
  let events; let rum;
  beforeEach(() => {
    vi.useFakeTimers(); events = [];
    const t0 = Date.now();
    rum = createRum({ now: () => Date.now() - t0, emit: (e, p) => events.push([e, p]), connection: () => '4g' });
  });
  afterEach(() => vi.useRealTimers());

  it('every listed screen has a rule and a test load', () => {
    expect(Object.keys(SCREEN_READY).sort()).toEqual(Object.keys(LOADS).sort());
    expect(hasOwnReady('calendar')).toBe(true);
    expect(hasOwnReady('bookings')).toBe(false);
  });

  for (const screen of Object.keys(LOADS)) {
    it(`${screen}: fires once, after the data, not on the skeleton`, async () => {
      rum.watchScreen(screen, {}, { explicit: hasOwnReady(screen) });
      const f = rum.trackFetch(() => new Promise((res) => setTimeout(() => res({ ok: true }), 100)));
      for (const [i, state] of LOADS[screen].entries()) {
        if (i === 1) { f('https://x/rest/v1/rpc/read'); await vi.advanceTimersByTimeAsync(100 + QUIET_MS + 50); } // the network settles while the skeleton shows
        if (SCREEN_READY[screen](state)) rum.screenReady(screen);
        expect(events).toHaveLength(i < DATA_STEP ? 0 : 1);
        await vi.advanceTimersByTimeAsync(400);
      }
      expect(events).toHaveLength(1);
      expect(events[0][1]).toMatchObject({ screen, ready_basis: 'screen_flag' });
      expect(events[0][1].timed_out).toBeUndefined();
      expect(events[0][1].ms).toBeGreaterThanOrEqual(400 * DATA_STEP); // stamped when the data state came, not when the network settled
    });
  }

  it('an error on screen is ready too (no false timed_out)', () => {
    expect(SCREEN_READY.calendar({ data: null, error: 'x' })).toBe(true);
    expect(SCREEN_READY.dashboard({ data: null, error: true })).toBe(true);
    expect(SCREEN_READY.staff_profile({ loading: false, record: null, error: 'x' })).toBe(true);
    expect(SCREEN_READY.customer_profile({ loading: false, data: null, error: 'x' })).toBe(true);
  });

  it('a ready for another screen is ignored (the calendar drawn under another view does not stop that view\'s clock)', async () => {
    rum.watchScreen('view/waitlist', {});
    rum.screenReady('calendar');
    expect(events).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(QUIET_MS + 10);
    expect(events[0][1]).toMatchObject({ screen: 'view/waitlist', ready_basis: 'network_settled' });
  });

  it('a screen that never draws its data is reported once as timed_out', async () => {
    rum.watchScreen('customers', {}, { explicit: true });
    await vi.advanceTimersByTimeAsync(20000);
    expect(events).toHaveLength(1);
    expect(events[0][1]).toMatchObject({ screen: 'customers', timed_out: true });
  });
});
