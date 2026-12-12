// ZNLY-457: real-user speed monitoring. Two events, both through the analytics wrapper (no-ops when PostHog is off, i.e. staging and local):
//   screen_ready  - ms from navigation (cold = full page load) or from the view switch to "the screen's first wave of requests has landed and been quiet for QUIET_MS"
//                   (the same "settled" definition the 28 Nov prod baseline used, so the numbers compare). A screen may pass its own `ready` flag instead (see ScreenReadyProbe).
//   slow_request  - a Supabase request that took over SLOW_MS (path normalised, never a url, never an id).
// PRIVACY: properties never carry names, phones, emails, booking numbers, ids or amounts. Paths keep at most 4 segments and drop uuid/number segments.
import { capture } from './analytics';

export const SLOW_MS = 2500;
export const QUIET_MS = 120;        // no request in flight for this long = the first wave has landed
export const MAX_WAIT_MS = 20000;   // a screen that never goes quiet is reported once with timed_out
export const SAMPLE_RATE = 1;       // 1 = every event; lower it here when traffic grows
const FIRST_BURST_MS = 3000;        // a request that STARTED within this long of navigation counts as the start-up burst

const ID_SEGMENT = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{3,})$/i;
/** '/rest/v1/users?select=…&id=eq.<uuid>' (or a full url) -> '/rest/v1/users'. Query dropped, id-like segments become ':id', max 4 segments. */
export function normalizePath(input) {
  let p = String(input ?? '');
  const proto = p.indexOf('://');
  if (proto >= 0) { const slash = p.indexOf('/', proto + 3); p = slash >= 0 ? p.slice(slash) : '/'; }
  p = p.split(/[?#]/)[0];
  const segs = p.split('/').filter(Boolean).slice(0, 4).map((s) => (ID_SEGMENT.test(s) ? ':id' : s));
  return `/${segs.join('/')}`;
}

/** The dashboard's ?view= names -> the screen names the speed dashboard groups by. Reports keep their own name (reports/<view>); anything unlisted is view/<view>. */
const VIEW_SCREEN = { dashboard: 'dashboard', calendar: 'calendar', bookings: 'bookings', customers: 'customers', payroll: 'payroll', reports: 'day_close', 'sales-daily': 'sales_daily', 'sales-all': 'sales_all', 'payments-all': 'payments_all',
  therapists: 'staff', 'therapists-inactive': 'staff', 'therapists-positions': 'staff', 'therapists-transfers': 'staff', roster: 'staff' };
export function screenForView(view, { isReports = false, isSettings = false } = {}) {
  const v = String(view || 'dashboard');
  if (VIEW_SCREEN[v]) return VIEW_SCREEN[v];
  if (isReports) return `reports/${v}`;
  if (isSettings) return 'settings';
  return `view/${v}`;
}

/**
 * ZNLY-515: screens that report their own "main content is drawn with data" moment (ready_basis screen_flag) through rum.screenReady(name) /
 * hooks/useScreenReady. Their probe waits for that flag instead of the network; every other screen keeps network_settled. Each screen's
 * condition lives here so it is tested in one place (skeleton = false, data or an error on screen = true).
 */
export const SCREEN_READY = {
  calendar: ({ data, error }) => !!data || !!error,
  dashboard: ({ data, error }) => data != null || !!error,
  customers: ({ loading }) => !loading,
  staff_profile: ({ loading, record, error }) => !loading && (!!record || !!error),
  customer_profile: ({ loading, data, error }) => !loading && (!!data || !!error),
};
export const hasOwnReady = (screen) => Object.prototype.hasOwnProperty.call(SCREEN_READY, screen);

export function createRum({ now = () => performance.now(), emit, setTimer = setTimeout, clearTimer = clearTimeout, connection = () => (typeof navigator !== 'undefined' ? navigator.connection?.effectiveType : undefined) || null, protocolOf = () => null,
  isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden',
  onVisibilityChange = (fn) => { if (typeof document !== 'undefined') document.addEventListener('visibilitychange', fn); } } = {}) {
  // ZNLY-617: a phone that sleeps mid-request (or a background tab) makes the timing measure the sleep (slow_request up to 2.8 h).
  // One listener per tracker (the app has one): every visibility change bumps visEpoch; a request or screen that saw the page hidden
  // at its start, or a change before it ended, emits nothing. Chosen: emit nothing (no hidden count), so PE's numbers are only awake time.
  let visEpoch = 0;
  // A cold screen is timed from the page origin, before this tracker existed: remember if the page was ever hidden since then (hidden now, or any change seen).
  let everHidden = false;
  try { everHidden = isHidden(); } catch { /* ignore */ }
  try { onVisibilityChange(() => { visEpoch++; everHidden = true; }); } catch { /* analytics must never break the app */ }
  const visMark = () => { try { return isHidden() ? -1 : visEpoch; } catch { return visEpoch; } };
  const wasHidden = (mark) => mark !== visEpoch; // -1 never equals an epoch
  let inflight = 0;
  let lastActivity = 0;
  let requestsSinceNav = 0;
  let navStart = 0;
  let cold = true;          // true until the first screen_ready or an explicit markNavigation()
  let screen = null;
  let watcher = null;       // { screen, props, startedAt, timer, done, fired }
  let background = false;   // ZNLY-490: the picker preload is running: its requests are not the screen's (not counted, not waited for)
  const waiters = new Set(); // whenSettled() callers, re-checked when a screen fires or the network goes quiet

  const out = (event, props) => { if (SAMPLE_RATE < 1 && Math.random() >= SAMPLE_RATE) return; emit?.(event, props); };

  // readyAt: when the screen's data landed (the last request's end for the network basis; now for a screen flag)
  const fire = (timedOut = false, readyAt = now()) => {
    const w = watcher; if (!w || w.done) return;
    w.done = true; w.fired = true; clearTimer(w.timer); clearTimer(w.maxTimer);
    if (wasHidden(w.vis) || (cold && everHidden)) { cold = false; waiters.forEach((f) => f()); return; } // the screen loaded while hidden: its time is not a load time
    const ms = Math.max(0, Math.round(readyAt - (cold ? 0 : Math.max(navStart, 0))));
    out('screen_ready', { screen: w.screen, ms, cold, request_count: requestsSinceNav, connection: connection(), ready_basis: w.explicit ? 'screen_flag' : 'network_settled', ...(timedOut ? { timed_out: true } : {}), ...(typeof w.props === 'function' ? w.props() : w.props) });
    cold = false;
    waiters.forEach((f) => f());
  };
  // Armed when the screen starts and again whenever the last in-flight request lands; no polling.
  const check = () => {
    const w = watcher; if (!w || w.done || w.explicitPending) return;
    if (inflight === 0 && now() - lastActivity >= QUIET_MS) fire(false, lastActivity);
  };
  const arm = () => { const w = watcher; if (w && !w.done && !w.explicitPending) { clearTimer(w.timer); w.timer = setTimer(check, QUIET_MS); } };

  const rum = {
    /** Wrap fetch: counts requests, reports the slow ones. */
    trackFetch(baseFetch) {
      return (input, init) => {
        // preload reads (GET) are invisible to screen_ready and the request count; a write (a save) during the preload still counts
        // shortcut: a user GET during the preload is skipped too (the preload only reads); upgrade to a per-request header if that gap matters
        if (background && String(init?.method || input?.method || 'GET').toUpperCase() === 'GET') return baseFetch(input, init);
        const url = typeof input === 'string' ? input : input?.url ?? String(input);
        const startedAt = now(); const vis = visMark();
        inflight++; requestsSinceNav++; lastActivity = startedAt;
        const finish = (ok) => {
          inflight = Math.max(0, inflight - 1);
          const t = now(); lastActivity = t;
          if (inflight === 0) { arm(); waiters.forEach((f) => f()); }
          const ms = Math.round(t - startedAt);
          if (ms > SLOW_MS && !wasHidden(vis)) {
            const props = { path: normalizePath(url), ms, first_burst: startedAt < FIRST_BURST_MS + (cold ? 0 : navStart), ok, screen, cold, connection: connection() };
            // the resource entry (and so the protocol) is only complete once the body has been read: look it up a moment later
            setTimer(() => out('slow_request', { ...props, protocol: protocolOf(url) }), 1000);
          }
        };
        let p;
        try { p = baseFetch(input, init); } catch (e) { finish(false); throw e; }
        return Promise.resolve(p).then((r) => { finish(r.ok !== false); return r; }, (e) => { finish(false); throw e; });
      };
    },
    /** A new navigation (view switch, successful sign-in): screens measure from here, and the request counter restarts. */
    markNavigation() { navStart = now(); cold = false; requestsSinceNav = 0; },
    setScreen(name) { screen = name; },
    /** ZNLY-490: true while the picker preload runs; a new screen (watchScreen) switches it off so its own requests count again. */
    setBackground(on) { background = !!on; },
    /**
     * Call `cb` once the screen has settled: the current screen's screen_ready has fired (or `maxWaitMs` passed, for a screen with no probe)
     * AND no request has been in flight for `quietMs`. Event-driven (no polling). Returns cancel().
     */
    whenSettled(cb, { quietMs = 500, maxWaitMs = 8000 } = {}) {
      let done = false; let timer = null; let deadline = false;
      const stop = () => { done = true; waiters.delete(step); clearTimer(timer); clearTimer(dl); };
      function step() {
        if (done) return;
        clearTimer(timer);
        if (!(deadline || watcher?.fired) || inflight > 0) return;
        timer = setTimer(() => { if (done) return; if (inflight === 0 && now() - lastActivity >= quietMs) { stop(); cb(); } else step(); }, quietMs);
      }
      const dl = setTimer(() => { deadline = true; step(); }, maxWaitMs);
      waiters.add(step); step();
      return stop;
    },
    /**
     * Start timing a screen. `props` (or a function returning them, read when the event fires) are added to the event.
     * Network-settled basis by default; { explicit: true } + setReady(true) lets a screen use its own "first data is on screen" flag.
     * Returns { setReady(bool), cancel() }. At most one watcher is active (a new screen replaces the old one).
     */
    watchScreen(name, props = {}, { explicit = false } = {}) {
      if (watcher && !watcher.done) { clearTimer(watcher.timer); clearTimer(watcher.maxTimer); watcher.done = true; }
      background = false;
      screen = name;
      const w = watcher = { screen: name, props, explicit, vis: visMark(), explicitPending: explicit, done: false, fired: false, timer: null, maxTimer: null };
      lastActivity = Math.max(lastActivity, now());
      arm();
      w.maxTimer = setTimer(() => fire(true), MAX_WAIT_MS);
      return {
        setReady(r) { if (watcher === w && explicit && r && w.explicitPending) { w.explicitPending = false; fire(); } },
        cancel() { if (watcher === w && !w.done) { w.done = true; clearTimer(w.timer); clearTimer(w.maxTimer); } },
      };
    },
    /** ZNLY-515: the screen `name` has drawn its main content with data. Counts only for the screen being watched with the explicit basis (once). */
    screenReady(name) {
      const w = watcher;
      if (w && !w.done && w.explicit && w.explicitPending && w.screen === name) { w.explicitPending = false; fire(); }
    },
    _state: () => ({ inflight, requestsSinceNav, cold, navStart }),
  };
  return rum;
}

const protocolOf = (url) => {
  try { const e = performance.getEntriesByName(url); return e.length ? (e[e.length - 1].nextHopProtocol || null) : null; } catch { return null; }
};
const emit = (event, props) => {
  if (import.meta.env.DEV) console.info(`[rum] ${event} ${JSON.stringify(props)}`); // dev-only visibility; PostHog itself is off locally
  capture(event, props);
};
export const rum = createRum({ emit, protocolOf });
