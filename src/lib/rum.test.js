import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { normalizePath, createRum, screenForView, SLOW_MS, QUIET_MS, MAX_WAIT_MS } from './rum';

vi.mock('./analytics', () => ({ capture: vi.fn() }));

describe('normalizePath (privacy: no ids, no query, no urls)', () => {
  it('keeps table and rpc paths, drops the query', () => {
    expect(normalizePath('https://x.supabase.co/rest/v1/users?select=id,email&id=eq.123e4567-e89b-12d3-a456-426614174000')).toBe('/rest/v1/users');
    expect(normalizePath('https://x.supabase.co/rest/v1/rpc/get_dashboard')).toBe('/rest/v1/rpc/get_dashboard');
  });
  it('turns uuid and long-number segments into :id', () => {
    expect(normalizePath('/rest/v1/customers/123e4567-e89b-12d3-a456-426614174000')).toBe('/rest/v1/customers/:id');
    expect(normalizePath('/rest/v1/x/9779800000000')).toBe('/rest/v1/x/:id');
  });
  it('cuts long paths to 4 segments and survives junk', () => {
    expect(normalizePath('/storage/v1/object/sign/bucket/some/private-file-name.png?token=abc')).toBe('/storage/v1/object/sign');
    expect(normalizePath('')).toBe('/');
    expect(normalizePath(undefined)).toBe('/');
  });
});

describe('rum tracker', () => {
  let events; let rum; let slow; const ok = () => Promise.resolve({ ok: true });
  beforeEach(() => {
    vi.useFakeTimers(); events = [];
    const t0 = Date.now(); // performance.now() is relative to page load; the fake clock must be too
    rum = createRum({ now: () => Date.now() - t0, emit: (e, p) => events.push([e, p]), connection: () => '4g', protocolOf: () => 'h3' });
    slow = (ms) => new Promise((res) => setTimeout(() => res({ ok: true }), ms));
  });
  afterEach(() => vi.useRealTimers());

  it('screen_ready fires once the first wave of requests has landed and been quiet, with the request count', async () => {
    const f = rum.trackFetch(() => slow(300));
    rum.watchScreen('bookings', { org: 'o', role: 'admin', branch_count: 2 });
    const a = f('https://x/rest/v1/a'); const b = f('https://x/rest/v1/b');
    await vi.advanceTimersByTimeAsync(300); await a; await b;
    expect(events).toHaveLength(0);                       // still inside the quiet window
    await vi.advanceTimersByTimeAsync(QUIET_MS + 10);
    expect(events).toHaveLength(1);
    const [name, p] = events[0];
    expect(name).toBe('screen_ready');
    expect(p).toMatchObject({ screen: 'bookings', cold: true, request_count: 2, connection: '4g', ready_basis: 'network_settled', org: 'o', role: 'admin', branch_count: 2 });
    expect(p.ms).toBe(300);                              // when the data landed, not when the quiet timer fired
  });
  it('a second wave that starts inside the quiet window extends the wait (chained requests count as one screen load)', async () => {
    const f = rum.trackFetch(() => slow(100));
    rum.watchScreen('calendar');
    f('x1'); await vi.advanceTimersByTimeAsync(100);
    await vi.advanceTimersByTimeAsync(40); f('x2');       // starts 40 ms after the first landed
    await vi.advanceTimersByTimeAsync(100 + QUIET_MS + 10);
    expect(events.filter((e) => e[0] === 'screen_ready')).toHaveLength(1);
    expect(events[0][1].request_count).toBe(2);
  });
  it('cold is true only for the first screen of a page load; markNavigation restarts the clock and the count', async () => {
    const f = rum.trackFetch(() => slow(50));
    rum.watchScreen('dashboard'); f('a'); await vi.advanceTimersByTimeAsync(400);
    expect(events[0][1].cold).toBe(true);
    await vi.advanceTimersByTimeAsync(5000);
    rum.markNavigation(); rum.watchScreen('customers'); f('b'); await vi.advanceTimersByTimeAsync(400);
    const p = events[1][1];
    expect(p).toMatchObject({ screen: 'customers', cold: false, request_count: 1 });
    expect(p.ms).toBeLessThan(400);                      // measured from the view switch, not from page load
  });
  it('props can be a function, read when the event fires (values that load after the screen mounts)', async () => {
    let branches = 0;
    rum.watchScreen('calendar', () => ({ branch_count: branches }));
    branches = 3;
    await vi.advanceTimersByTimeAsync(QUIET_MS + 10);
    expect(events[0][1].branch_count).toBe(3);
  });
  it('a screen with no requests is ready after the quiet window (cached / static screens)', async () => {
    rum.watchScreen('settings'); await vi.advanceTimersByTimeAsync(QUIET_MS + 10);
    expect(events[0][1]).toMatchObject({ screen: 'settings', request_count: 0 });
  });
  it('an explicit screen flag waits for the flag, not for the network', async () => {
    const w = rum.watchScreen('bookings', {}, { explicit: true });
    await vi.advanceTimersByTimeAsync(1000); expect(events).toHaveLength(0);
    w.setReady(true);
    expect(events[0][1]).toMatchObject({ ready_basis: 'screen_flag' });
    w.setReady(true); expect(events).toHaveLength(1);    // only once
  });
  it('leaving a screen before it is ready emits nothing; a screen that never settles is reported once as timed_out', async () => {
    const w = rum.watchScreen('a'); w.cancel(); await vi.advanceTimersByTimeAsync(QUIET_MS * 3);
    expect(events).toHaveLength(0);
    const never = rum.trackFetch(() => new Promise(() => {}));
    rum.watchScreen('b'); never('x'); await vi.advanceTimersByTimeAsync(MAX_WAIT_MS + 10);
    expect(events).toHaveLength(1); expect(events[0][1]).toMatchObject({ screen: 'b', timed_out: true });
  });
  it('slow_request fires only over the threshold, with a normalised path, protocol and no query/ids', async () => {
    const f = rum.trackFetch(() => slow(SLOW_MS + 100));
    rum.setScreen('bookings');
    const p = f('https://x.supabase.co/rest/v1/users?id=eq.123e4567-e89b-12d3-a456-426614174000&email=eq.a@b.c');
    await vi.advanceTimersByTimeAsync(SLOW_MS + 100); await p;
    await vi.advanceTimersByTimeAsync(1100);
    const e = events.find((x) => x[0] === 'slow_request');
    expect(e[1]).toMatchObject({ path: '/rest/v1/users', protocol: 'h3', screen: 'bookings', first_burst: true, ok: true });
    expect(JSON.stringify(e[1])).not.toMatch(/123e4567|a@b\.c|supabase\.co/);
    const quick = rum.trackFetch(ok); await quick('https://x/rest/v1/a'); await vi.advanceTimersByTimeAsync(1100);
    expect(events.filter((x) => x[0] === 'slow_request')).toHaveLength(1);
  });
  it('a failed request still counts down in-flight (never blocks screen_ready) and reports ok:false when slow', async () => {
    const f = rum.trackFetch(() => new Promise((_, rej) => setTimeout(() => rej(new Error('net')), SLOW_MS + 50)));
    const p = f('https://x/rest/v1/a').catch(() => 'failed');
    await vi.advanceTimersByTimeAsync(SLOW_MS + 60); expect(await p).toBe('failed');
    await vi.advanceTimersByTimeAsync(1100);
    expect(events.find((x) => x[0] === 'slow_request')[1].ok).toBe(false);
    expect(rum._state().inflight).toBe(0);
  });

  // ZNLY-490: the picker preload starts only after the screen has settled
  it('whenSettled does not start before screen_ready, then waits for 500 ms without a request', async () => {
    const f = rum.trackFetch(() => slow(300));
    const cb = vi.fn();
    rum.watchScreen('payroll'); rum.whenSettled(cb);
    f('https://x/rest/v1/a');
    await vi.advanceTimersByTimeAsync(300);
    expect(cb).not.toHaveBeenCalled();                    // screen not ready yet
    await vi.advanceTimersByTimeAsync(QUIET_MS + 10);
    expect(events[0][0]).toBe('screen_ready'); expect(cb).not.toHaveBeenCalled(); // ready, but the 500 ms quiet is not over
    await vi.advanceTimersByTimeAsync(500);
    expect(cb).toHaveBeenCalledTimes(1);
  });
  it('whenSettled waits while a request is in flight, and a request inside the quiet window restarts it', async () => {
    const f = rum.trackFetch(() => slow(100));
    const cb = vi.fn();
    rum.watchScreen('payroll'); await vi.advanceTimersByTimeAsync(QUIET_MS + 10); // ready (no requests)
    rum.whenSettled(cb);
    await vi.advanceTimersByTimeAsync(400); f('https://x/rest/v1/late');
    await vi.advanceTimersByTimeAsync(550); expect(cb).not.toHaveBeenCalled(); // the request ended at 500: its quiet window ends at 1000
    await vi.advanceTimersByTimeAsync(100); expect(cb).toHaveBeenCalledTimes(1);
  });
  it('whenSettled on a screen with no probe starts after maxWaitMs, and cancel() stops it', async () => {
    const cb = vi.fn(); const cb2 = vi.fn();
    rum.whenSettled(cb, { maxWaitMs: 2000 }); const stop = rum.whenSettled(cb2, { maxWaitMs: 2000 }); stop();
    await vi.advanceTimersByTimeAsync(1900); expect(cb).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(700); expect(cb).toHaveBeenCalledTimes(1); expect(cb2).not.toHaveBeenCalled();
  });
  it('a new screen (view switch) holds it back again until that screen is ready', async () => {
    const f = rum.trackFetch(() => slow(300));
    const cb = vi.fn();
    rum.watchScreen('dashboard'); await vi.advanceTimersByTimeAsync(QUIET_MS + 10);
    rum.watchScreen('payroll'); f('https://x/rest/v1/p'); rum.whenSettled(cb);
    await vi.advanceTimersByTimeAsync(900); expect(cb).not.toHaveBeenCalled(); // payroll fired at ~420 ms, its own quiet ends ~920 ms
    await vi.advanceTimersByTimeAsync(200); expect(cb).toHaveBeenCalledTimes(1);
  });
  it('a save during the preload is still tracked and reported slow; the preload read is not', async () => {
    const f = rum.trackFetch(() => slow(SLOW_MS + 100));
    rum.setBackground(true);
    f('https://x/rest/v1/preload');                      // GET: skipped
    expect(rum._state().inflight).toBe(0);
    f('https://x/rest/v1/bookings', { method: 'PATCH' }); // user save: counted
    expect(rum._state().inflight).toBe(1);
    await vi.advanceTimersByTimeAsync(SLOW_MS + 1200);
    expect(events.some(([n, p]) => n === 'slow_request' && p.path.includes('bookings'))).toBe(true);
  });
  it('background (preload) requests are not counted and never hold screen_ready', async () => {
    const f = rum.trackFetch(() => slow(1000));
    rum.setBackground(true); f('https://x/rest/v1/preload');
    rum.watchScreen('customers');                          // a new screen switches background off
    await vi.advanceTimersByTimeAsync(QUIET_MS + 10);
    expect(events[0][1].request_count).toBe(0);
    rum.setBackground(true); f('https://x/rest/v1/more'); rum.setBackground(false);
    expect(rum._state().inflight).toBe(0);
  });
});

describe('screenForView', () => {
  it('maps the dashboard views to the screen names the speed dashboard groups by', () => {
    expect(screenForView('bookings')).toBe('bookings');
    expect(screenForView('therapists-transfers')).toBe('staff');
    expect(screenForView('reports')).toBe('day_close');
    expect(screenForView('sales-daily')).toBe('sales_daily');
    expect(screenForView('sales-all')).toBe('sales_all');
    expect(screenForView('payments-all')).toBe('payments_all');
    expect(screenForView('business-health', { isReports: true })).toBe('reports/business-health');
    expect(screenForView('services', { isSettings: true })).toBe('settings');
    expect(screenForView('vouchers')).toBe('view/vouchers');
    expect(screenForView(undefined)).toBe('dashboard');
  });
});

// ZNLY-617: a phone that slept (or a hidden tab) must not report its sleep as request or screen time
describe('rum: hidden page', () => {
  let events; let rum; let hidden; let change;
  beforeEach(() => {
    vi.useFakeTimers(); events = []; hidden = false;
    const t0 = Date.now();
    rum = createRum({ now: () => Date.now() - t0, emit: (e, p) => events.push([e, p]), protocolOf: () => null,
      isHidden: () => hidden, onVisibilityChange: (fn) => { change = () => { fn(); }; } });
  });
  afterEach(() => vi.useRealTimers());
  const slow = (ms) => () => new Promise((res) => setTimeout(() => res({ ok: true }), ms));

  it('a request that saw the page hidden emits no slow_request', async () => {
    const f = rum.trackFetch(slow(SLOW_MS * 10));
    const p = f('https://x/rest/v1/a');
    hidden = true; change(); await vi.advanceTimersByTimeAsync(SLOW_MS * 5); hidden = false; change();
    await vi.advanceTimersByTimeAsync(SLOW_MS * 5 + 1100); await p;
    expect(events.filter((x) => x[0] === 'slow_request')).toHaveLength(0);
  });
  it('a request started while hidden emits no slow_request', async () => {
    hidden = true;
    const p = rum.trackFetch(slow(SLOW_MS + 100))('https://x/rest/v1/a');
    await vi.advanceTimersByTimeAsync(SLOW_MS + 1300); await p;
    expect(events.filter((x) => x[0] === 'slow_request')).toHaveLength(0);
  });
  it('a visible slow request still emits slow_request', async () => {
    const p = rum.trackFetch(slow(SLOW_MS + 100))('https://x/rest/v1/a');
    await vi.advanceTimersByTimeAsync(SLOW_MS + 1300); await p;
    expect(events.filter((x) => x[0] === 'slow_request')).toHaveLength(1);
  });
  it('a cold load is skipped when the page was hidden and restored before the watcher mounted', async () => {
    const f = rum.trackFetch(slow(300));
    hidden = true; change(); hidden = false; change(); // before watchScreen (ProtectedRoute still waiting for the profile)
    rum.watchScreen('bookings'); f('a');
    await vi.advanceTimersByTimeAsync(300 + QUIET_MS + 10);
    expect(events).toHaveLength(0);
  });
  it('a cold load visible throughout still reports', async () => {
    const f = rum.trackFetch(slow(300));
    rum.watchScreen('bookings'); f('a');
    await vi.advanceTimersByTimeAsync(300 + QUIET_MS + 10);
    expect(events.map((e) => e[1].screen)).toEqual(['bookings']);
  });
  it('a screen that loaded across a hidden spell emits no screen_ready; the next screen still does', async () => {
    const f = rum.trackFetch(slow(300));
    rum.watchScreen('bookings'); f('a'); hidden = true; change(); hidden = false; change();
    await vi.advanceTimersByTimeAsync(300 + QUIET_MS + 10);
    expect(events).toHaveLength(0);
    rum.markNavigation(); rum.watchScreen('calendar'); f('b');
    await vi.advanceTimersByTimeAsync(300 + QUIET_MS + 10);
    expect(events.map((e) => e[1].screen)).toEqual(['calendar']);
  });
});
