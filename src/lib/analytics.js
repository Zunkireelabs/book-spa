// posthog-js (~500 KB) is loaded with a dynamic import() so it stays out of the entry bundle (ZNLY-508).
// Calls made before it has loaded are queued and replayed in order once init finishes, so no event is lost.
let posthog = null;
let _started = false;
const _queue = [];
const run = (fn) => { if (posthog) fn(posthog); else if (_started) _queue.push(fn); };

// ZNLY-617 privacy: a URL sent to PostHog keeps its origin, org slug and route words only.
// Query and hash go (?open=<customer id>), and an id-like segment becomes ':id': a uuid, a pure number,
// or a long token with a digit (the public bill link /:orgSlug/bill/:token: that token IS the key to a customer's bill).
const URL_ID_SEGMENT = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d+|(?=[\w-]*\d)[\w-]{16,})$/i;
export function scrubUrl(url) {
  if (typeof url !== 'string') return url;
  const [, origin = '', path] = url.split(/[?#]/)[0].match(/^([a-z][a-z\d+.-]*:\/\/[^/]*)?(.*)$/is);
  // The first segment is always the org slug or a route word (Routes.jsx), so it is never redacted: a slug may hold digits.
  return origin + path.split('/').map((seg, i) => (i > 1 && URL_ID_SEGMENT.test(seg) ? ':id' : seg)).join('/');
}

// $current_url, $referrer, $pathname and their $initial_* / $session_entry_* / $prev_pageview_* forms, at any depth
// (web vitals nest a $current_url, a plain navigationURL and an attribution.url inside each metric), in properties, $set and $set_once.
const URL_KEY = /^\$.*(?:url|referrer|pathname)$|^(?:url|navigationURL)$/;
function scrubDeep(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 3) return;
  for (const k of Object.keys(obj)) {
    if (typeof obj[k] === 'string') { if (URL_KEY.test(k)) obj[k] = scrubUrl(obj[k]); }
    else scrubDeep(obj[k], depth + 1);
  }
}
// Runs on EVERY event PostHog sends (its own $pageleave, $web_vitals, $identify too), not only ours.
export function scrubEvent(event) {
  try { scrubDeep(event?.properties); scrubDeep(event?.$set); scrubDeep(event?.$set_once); } catch { /* analytics must never break the app */ }
  return event;
}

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
      // ZNLY-617: recorded network requests (Supabase urls carry filters like ?customer_phone=eq.…) and the initial page entry keep only the scrubbed url.
      // The recording's own page href (rrweb meta event) has no hook in posthog-js 1.453: only its hash can be dropped (disable_capture_url_hashes).
      maskCapturedNetworkRequestFn: (req) => { try { return { ...req, name: scrubUrl(req.name) }; } catch { return null; } },
    },
    before_send: scrubEvent,
    disable_capture_url_hashes: true,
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
//
// ZNLY-617: business refusals the app expects and shows the user a plain message for: tagged `expected: true`, still counted.
// P0002 extend_booking refused (EXTEND_REFUSED, arrives as HTTP 500), P0008 punch_in with a shift already open (PUNCH_OPEN_EXISTS),
// PT409 bookings PATCH conflict (409). Without the tag they read as outages.
export const EXPECTED_API_CODES = new Set(['P0002', 'P0008', 'PT409']);
export function captureApiError(payload = {}) {
  const { code, status, table, method, attempts, recovered } = payload;
  const props = { code, status, table, method, attempts, recovered };
  if (EXPECTED_API_CODES.has(code)) props.expected = true;
  run((ph) => ph.capture('api_error', props));
}

export function setGroup(groupType, groupKey, groupProperties = {}) {
  run((ph) => ph.group(groupType, groupKey, groupProperties));
}

export function isFeatureEnabled(flag) {
  return posthog ? posthog.isFeatureEnabled(flag) : false;
}
