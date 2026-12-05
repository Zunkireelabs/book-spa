/* global __READY__ */
// Installed in the page right before an interaction. Records event timings (for INP) and when the ready selector first appears.
// __READY__ is replaced by the driver with JSON: null or { sel, text } (text optional: an element matching sel whose textContent contains it).
(() => {
  const ready = __READY__;
  performance.setResourceTimingBufferSize(5000);
  const s = window.__ia = { armedAt: performance.now(), n0: performance.getEntriesByType('resource').length, events: [], readyAt: null };
  try {
    const po = new PerformanceObserver((l) => l.getEntries().forEach((e) => s.events.push({ name: e.name, start: e.startTime, dur: e.duration, id: e.interactionId || 0 })));
    po.observe({ type: 'event', durationThreshold: 16, buffered: false }); s.po = po;
  } catch (e) { s.err = String(e); }
  // the click's own timestamp, so CLI latency between arm and click is not counted
  ['pointerdown', 'mousedown', 'click', 'keydown', 'beforeinput', 'input'].forEach((t) => addEventListener(t, (e) => { if (s.clickAt == null) s.clickAt = e.timeStamp; }, { capture: true, once: true }));
  if (ready) {
    const hit = () => [...document.querySelectorAll(ready.sel)].some((el) => !ready.text || (el.textContent || '').toLowerCase().includes(ready.text.toLowerCase()) );
    const tick = () => { if (s.readyAt == null && s.clickAt != null && hit()) s.readyAt = performance.now(); if (s.readyAt == null) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }
  return 'armed';
})()
