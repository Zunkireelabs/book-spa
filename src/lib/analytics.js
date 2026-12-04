// posthog-js (~500 KB) is loaded with a dynamic import() so it stays out of the entry bundle (ZNLY-508).
// Calls made before it has loaded are queued and replayed in order once init finishes, so no event is lost.
let posthog = null;
let _started = false;
const _queue = [];
const run = (fn) => { if (posthog) fn(posthog); else if (_started) _queue.push(fn); };

export function init() {
  const key = import.meta.env.VITE_POSTHOG_KEY;
  if (!key || _started) return;
  _started = true;

  // Wait for the page to finish loading and the browser to go idle, so the 128 KB gz library never competes with the screen (LCP). Events queue meanwhile.
  const idle = () => new Promise((res) => {
    const go = () => (window.requestIdleCallback ? window.requestIdleCallback(() => res(), { timeout: 4000 }) : setTimeout(res, 1000));
    if (typeof document === 'undefined') res(); // tests / non-browser
    else if (document.readyState === 'complete') go(); else window.addEventListener('load', go, { once: true });
  });
  return idle().then(() => import('posthog-js')).then(({ default: ph }) => {
  ph.init(key, {
    api_host: import.meta.env.VITE_POSTHOG_HOST || 'https://us.i.posthog.com',
    // Explicit capture only — no auto-click/DOM scraping (safer for PII)
    autocapture: false,
    // Mask all form inputs in session recordings
    session_recording: {
      maskAllInputs: true,
      maskTextSelector: '[data-ph-mask]',
    },
    // Honour browser Do-Not-Track
    respect_dnt: true,
    // Capture page-views ourselves where needed
    capture_pageview: false,
    persistence: 'localStorage',
    // ZNLY-457: Core Web Vitals (LCP, INP, CLS, FCP, TTFB) via PostHog's own capture, batched with its other events (no extra request before first paint).
    // The project must also have "Web vitals" switched on in PostHog settings (see docs/PERFORMANCE.md).
    capture_performance: { web_vitals: true, web_vitals_allowed_metrics: ['LCP', 'INP', 'CLS', 'FCP', 'TTFB'] },
  });

  posthog = ph;
  _queue.splice(0).forEach((fn) => { try { fn(ph); } catch { /* analytics must never break the app */ } });
  }).catch(() => { _started = false; _queue.length = 0; });
}

export function identify(userId, properties = {}) {
  run((ph) => ph.identify(userId, properties));
}

export function reset() {
  run((ph) => ph.reset());
}

export function capture(event, properties = {}) {
  run((ph) => ph.capture(event, properties));
}

// Emitted from the Supabase fetch wrapper (see lib/supabaseRetry.js), which is the
// single choke point every request in the app passes through.
//
// `table` is a bare table name, never a URL — PostgREST encodes filters into the
// query string (?customer_phone=eq.977...), so forwarding a URL would leak customer
// PII into PostHog.
//
// `recovered: true` means the retry worked and the user saw nothing. That is the
// early-warning signal: it says the problem is happening while it is still
// invisible. `recovered: false` means the user saw an error.
export function captureApiError(payload = {}) {
  const { code, status, table, method, attempts, recovered } = payload;
  run((ph) => ph.capture('api_error', { code, status, table, method, attempts, recovered }));
}

export function setGroup(groupType, groupKey, groupProperties = {}) {
  run((ph) => ph.group(groupType, groupKey, groupProperties));
}

export function isFeatureEnabled(flag) {
  return posthog ? posthog.isFeatureEnabled(flag) : false;
}
