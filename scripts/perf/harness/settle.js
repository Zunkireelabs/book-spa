/* global __HASREADY__, __WINDOW__ */
// Waits for the interaction to finish (ready selector seen, and no new Supabase request for QUIET ms; max 10 s), then reports. Paths only, never bodies.
// __WINDOW__ (ms, 0 = off): a fixed window instead (idle / realtime scenarios); the driver has already waited it out, every request in it counts,
// and `ticks` gives the count per 60 s from time zero.
(async () => {
  const QUIET = 450, WIN = __WINDOW__, s = window.__ia, isApi = (e) => /:56421\/|supabase\.co\//.test(e.name);
  const t0 = performance.now(); let last = -1, lc = performance.now();
  while (!WIN && performance.now() - t0 < 10000) {
    const api = performance.getEntriesByType('resource').slice(s.n0).filter(isApi);
    const sig = api.length * 1e7 + Math.round(Math.max(0, ...api.map((e) => e.responseEnd)));
    if (sig !== last) { last = sig; lc = performance.now(); }
    if ((s.readyAt != null || !__HASREADY__) && performance.now() - lc >= QUIET) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  await new Promise((r) => setTimeout(r, 100)); // let the last event-timing entries flush
  const c = s.clickAt ?? s.armedAt;
  const api = performance.getEntriesByType('resource').slice(s.n0).filter(isApi).filter((e) => e.startTime >= c - 5 && (!WIN || e.startTime <= c + WIN));
  const p = (e) => new URL(e.name).pathname.replace(/^\/(rest|auth|functions)\/v1\//, '');
  const paths = {}; api.forEach((e) => { const k = p(e); paths[k] = (paths[k] || 0) + 1; });
  const inter = s.events.filter((e) => e.id > 0);
  return JSON.stringify({
    clicked: s.clickAt != null, reqs: api.length,
    dataMs: api.length ? Math.round(Math.max(...api.map((e) => e.responseEnd)) - c) : 0,
    readyMs: s.readyAt != null ? Math.round(s.readyAt - c) : null,
    inpMs: inter.length ? Math.round(Math.max(...inter.map((e) => e.dur))) : null,
    paths,
    ...(WIN ? { ticks: api.reduce((t, e) => { const i = Math.max(0, Math.floor((e.startTime - c) / 60000)); t[i] = (t[i] || 0) + 1; return t; }, Array(Math.ceil(WIN / 60000)).fill(0)) } : {}),
  });
})()
