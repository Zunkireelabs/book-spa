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
