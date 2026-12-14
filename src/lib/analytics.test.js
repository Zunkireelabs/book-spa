import { describe, it, expect, afterEach, vi } from 'vitest';
import { captureApiError } from './analytics';

// Staging intentionally ships without VITE_POSTHOG_KEY, so init() never runs and
// _initialized stays false. captureApiError sits on the request path, so a throw
// here would turn a silent recovery into a broken page — on staging only, which
// is exactly where it would go unnoticed.
describe('captureApiError', () => {
  it('no-ops without throwing when PostHog was never initialized', () => {
    expect(() =>
      captureApiError({
        code: '25P02',
        status: 500,
        table: 'bookings',
        method: 'GET',
        attempts: 2,
        recovered: true,
      })
    ).not.toThrow();
  });

  it('tolerates a completely empty payload', () => {
    expect(() => captureApiError({})).not.toThrow();
    expect(() => captureApiError()).not.toThrow();
  });
});

// These tests need `_initialized` to actually be true so the call reaches
// `posthog.capture(...)` — the line the two tests above never execute. They load a
// fresh copy of the module (via resetModules + dynamic import) so this initialized
// instance is isolated from the module instance the tests above rely on staying
// uninitialized.
describe('captureApiError, once initialized', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.doUnmock('posthog-js');
    vi.resetModules();
  });

  it('forwards the exact destructured payload shape to posthog.capture', async () => {
    vi.resetModules();
    vi.doMock('posthog-js', () => ({
      default: { init: vi.fn(), capture: vi.fn() },
    }));
    vi.stubEnv('VITE_POSTHOG_KEY', 'phc_test');

    const posthog = (await import('posthog-js')).default;
    const mod = await import('./analytics');
    await mod.init();

    const payload = {
      code: '25P02',
      status: 500,
      table: 'bookings',
      method: 'GET',
      attempts: 2,
      recovered: true,
    };
    mod.captureApiError(payload);

    expect(posthog.capture).toHaveBeenCalledWith('api_error', payload);
  });

  it('still captures a 5xx with a null code (non-JSON proxy error body)', async () => {
    vi.resetModules();
    vi.doMock('posthog-js', () => ({
      default: { init: vi.fn(), capture: vi.fn() },
    }));
    vi.stubEnv('VITE_POSTHOG_KEY', 'phc_test');

    const posthog = (await import('posthog-js')).default;
    const mod = await import('./analytics');
    await mod.init();

    const payload = {
      code: null,
      status: 502,
      table: 'bookings',
      method: 'GET',
      attempts: 3,
      recovered: false,
    };
    mod.captureApiError(payload);

    expect(posthog.capture).toHaveBeenCalledWith('api_error', payload);
  });
});

// ZNLY-617: no ids or tokens in any url PostHog receives
import { scrubUrl, scrubEvent } from './analytics';
const U = '123e4567-e89b-12d3-a456-426614174000';
const TOKEN = 'a3f9c2e1b4d5a6f7e8d9c0b1a2f3e4d5c6b7a8f9e0d1c2b3a4f5e6d7c8b9a0f1';
describe('scrubUrl', () => {
  it.each([
    [`https://app.zennly.io/samis/bookings/${U}`, 'https://app.zennly.io/samis/bookings/:id'],
    [`/samis/bill/${TOKEN}`, '/samis/bill/:id'],
    [`/samis/staff/${U}`, '/samis/staff/:id'],
    [`/samis/locations/${U}`, '/samis/locations/:id'],
    [`/samis/services/${U}`, '/samis/services/:id'],
    [`/samis/customers/${U}`, '/samis/customers/:id'],
    [`/samis/customers/${U}/messages`, '/samis/customers/:id/messages'],
    [`/platform/dashboard/${U}`, '/platform/dashboard/:id'],
    [`/booking-details/${U}`, '/booking-details/:id'],
    ['/samis/bookings/1042', '/samis/bookings/:id'],
  ])('%s', (input, out) => expect(scrubUrl(input)).toBe(out));
  it('drops the query and the hash', () => {
    expect(scrubUrl(`https://app.zennly.io/nuad-thai-spa/dashboard?view=customers&open=${U}#x`)).toBe('https://app.zennly.io/nuad-thai-spa/dashboard');
  });
  it('leaves a plain route and non-strings alone', () => {
    expect(scrubUrl('https://app.zennly.io/nuad-thai-spa/attendance-calendar')).toBe('https://app.zennly.io/nuad-thai-spa/attendance-calendar');
    expect(scrubUrl('/samis/staff/new')).toBe('/samis/staff/new');
    expect(scrubUrl(undefined)).toBe(undefined);
  });
  it('scrubEvent cleans url keys in properties, $set_once and nested web vitals, and never throws', () => {
    const e = scrubEvent({ properties: { $current_url: `https://a.io/s/bookings/${U}?open=1`, $pathname: `/s/bill/${TOKEN}`, $referrer: 'https://a.io/s?open=2',
      $web_vitals_LCP_event: { $current_url: `https://a.io/s/customers/${U}` }, note: `/s/customers/${U}` }, $set_once: { $initial_current_url: `https://a.io/s?open=${U}` } });
    expect(e.properties).toMatchObject({ $current_url: 'https://a.io/s/bookings/:id', $pathname: '/s/bill/:id', $referrer: 'https://a.io/s', $web_vitals_LCP_event: { $current_url: 'https://a.io/s/customers/:id' } });
    expect(e.$set_once.$initial_current_url).toBe('https://a.io/s');
    expect(scrubEvent(null)).toBe(null);
  });
  it('scrubs the real $web_vitals_LCP_event shape: $current_url, navigationURL and attribution.url', () => {
    const bill = `https://app.zennly.io/samis/bill/${TOKEN}`;
    const e = scrubEvent({ properties: { $current_url: bill, $web_vitals_LCP_event: { name: 'LCP', navigationURL: bill, $current_url: bill, attribution: { url: bill, element: 'img' } } } });
    expect(JSON.stringify(e)).not.toContain(TOKEN);
    expect(e.properties.$web_vitals_LCP_event).toMatchObject({ navigationURL: 'https://app.zennly.io/samis/bill/:id', attribution: { url: 'https://app.zennly.io/samis/bill/:id', element: 'img' } });
  });
  it('keeps an org slug with digits, still redacts later segments', () => {
    expect(scrubUrl('/nuad-thai-spa-2026/dashboard')).toBe('/nuad-thai-spa-2026/dashboard');
    expect(scrubUrl(`https://a.io/nuad-thai-spa-2026/bill/${TOKEN}`)).toBe('https://a.io/nuad-thai-spa-2026/bill/:id');
    expect(scrubUrl(`/samis/customers/${U}`)).toBe('/samis/customers/:id');
  });
});

describe('captureApiError expected refusals', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.doUnmock('posthog-js'); vi.resetModules(); });
  it.each([['P0002', 500, true], ['P0008', 400, true], ['PT409', 409, true], ['25P02', 500, undefined]])('%s -> expected %s', async (code, status, expected) => {
    vi.resetModules();
    vi.doMock('posthog-js', () => ({ default: { init: vi.fn(), capture: vi.fn() } }));
    vi.stubEnv('VITE_POSTHOG_KEY', 'phc_test');
    const posthog = (await import('posthog-js')).default;
    const mod = await import('./analytics');
    await mod.init();
    mod.captureApiError({ code, status, table: 'rpc', method: 'POST', attempts: 1, recovered: false });
    expect(posthog.capture.mock.calls[0][1].expected).toBe(expected);
    expect(posthog.init.mock.calls[0][1].before_send).toBe(mod.scrubEvent); // every event, not only ours
  });
});
