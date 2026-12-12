// Axis-lock maths for the calendar scroller (ZNLY-302). Pure helpers: no DOM, so they are unit-tested.
// Vertical is favoured: hours are what people scroll most, and a thumb swipe is rarely a clean horizontal line.

export const TOUCH_THRESHOLD = 8;    // px of finger travel before a swipe picks its axis
export const HORIZONTAL_BIAS = 1.2;  // horizontal only when |dx| > 1.2 * |dy|
export const WHEEL_IDLE_MS = 120;    // a gap this long ends a wheel / trackpad burst
export const WHEEL_LOCK_PX = 6;      // accumulated travel before a wheel burst commits to an axis
export const DIAGONAL_RATIO = 0.3;   // a wheel event is "diagonal" (and gets intercepted) only when minor/major is above this
export const FLICK_SPEED = 0.3;      // px per ms: a release faster than this moves on to the next column

// Which axis does a finger drag of (dx, dy) belong to? null = not decided yet (still under the threshold).
export function pickTouchAxis(dx, dy, { threshold = TOUCH_THRESHOLD, bias = HORIZONTAL_BIAS } = {}) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (Math.max(ax, ay) < threshold) return null;
  return ax > bias * ay ? 'x' : 'y';
}

// Dominant axis of a single wheel event (same bias), or null for no movement.
export function wheelAxis(dx, dy, bias = HORIZONTAL_BIAS) {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax === 0 && ay === 0) return null;
  return ax > bias * ay ? 'x' : 'y';
}

// A wheel / trackpad burst: the first events decide the axis, the rest of the burst (until WHEEL_IDLE_MS of quiet) keeps it.
// feed(now, dx, dy) -> { dx, dy, changed }. Only a clearly diagonal event (minor axis above DIAGONAL_RATIO of the major) is
// altered (minor zeroed, changed = true: the caller must preventDefault and scroll the kept axis itself). Everything else
// passes through untouched (changed = false) so native trackpad smoothness and momentum are never disturbed.
export function createWheelBurst({ idleMs = WHEEL_IDLE_MS, lockPx = WHEEL_LOCK_PX, ratio = DIAGONAL_RATIO } = {}) {
  let axis = null;
  let last = -Infinity;
  let sx = 0;
  let sy = 0;
  return {
    feed(now, dx, dy) {
      if (now - last > idleMs) { axis = null; sx = 0; sy = 0; }
      last = now;
      if (!axis) {
        sx += dx; sy += dy;
        if (Math.max(Math.abs(sx), Math.abs(sy)) >= lockPx) axis = wheelAxis(sx, sy);
      }
      const use = axis || wheelAxis(sx, sy) || wheelAxis(dx, dy);
      const major = use === 'x' ? Math.abs(dx) : Math.abs(dy);
      const minor = use === 'x' ? Math.abs(dy) : Math.abs(dx);
      if (!use || minor === 0 || minor <= ratio * major) return { dx, dy, changed: false };
      return { dx: use === 'y' ? 0 : dx, dy: use === 'x' ? 0 : dy, changed: true };
    },
    get axis() { return axis; },
  };
}

// Where a horizontal drag settles on release (phone Day view): the nearest whole column, or the next one in the
// direction of a quick flick. `left` = scrollLeft now, `velocity` = px/ms of scrollLeft (positive = moving to later columns).
export function snapTarget({ left, velocity = 0, colW, max, flick = FLICK_SPEED }) {
  if (!colW || colW <= 0) return Math.max(0, Math.min(max, left));
  const at = left / colW;
  let k = Math.round(at);
  if (Math.abs(velocity) > flick) k = velocity > 0 ? Math.ceil(at - 1e-6) : Math.floor(at + 1e-6);
  return Math.max(0, Math.min(max, k * colW));
}

// Free release (Week / 4-day on a phone: no snap): coast a little way in the direction of travel.
export function coastTarget({ left, velocity = 0, max, ms = 220 }) {
  return Math.max(0, Math.min(max, left + velocity * ms));
}

// ZNLY-666 R5: the finger swipe handlers (moved out of CalendarGrid so the guard is unit-tested). While a card is picked or
// dragged (isCardActive) the swipe does nothing: no scrollLeft change, no snap/coast. A pick that starts mid-swipe calls cancel().
export function touchSwipeHandlers({ el, st, isCardActive, getCfg, animateTo, cancelAnim, maxLeft }) {
  const cancel = () => { st.dragging = false; st.axis = null; cancelAnim(); };
  const onStart = (e) => {
    st.touching = true;
    cancelAnim();
    if (e.touches.length > 1) { st.multi = true; st.axis = null; st.dragging = false; return; }
    st.multi = false; st.axis = null; st.dragging = false; st.v = 0;
    st.x0 = e.touches[0].clientX; st.y0 = e.touches[0].clientY; st.sl = el.scrollLeft;
    st.lastLeft = st.sl; st.lastT = e.timeStamp;
  };
  const onMove = (e) => {
    if (isCardActive()) { cancel(); return; }
    if (st.multi || e.touches.length > 1) return;
    const x = e.touches[0].clientX;
    if (!st.axis) st.axis = pickTouchAxis(st.x0 - x, st.y0 - e.touches[0].clientY);
    if (st.axis !== 'x' || el.closest('.scroll-locked')) return;
    st.dragging = true;
    const left = Math.max(0, Math.min(maxLeft(), st.sl + (st.x0 - x)));
    el.scrollLeft = left;
    const dt = e.timeStamp - st.lastT;
    if (dt > 0) { st.v = 0.7 * ((left - st.lastLeft) / dt) + 0.3 * st.v; st.lastLeft = left; st.lastT = e.timeStamp; }
  };
  const onEnd = (e) => {
    if (e.touches.length > 0) return;
    st.touching = false;
    if (st.multi) { st.multi = false; return; }
    if (isCardActive()) { st.dragging = false; return; }
    if (!st.dragging) return;
    st.dragging = false;
    // the finger that dragged must not also "tap" the card it lifted from
    const swallow = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
    el.addEventListener('click', swallow, true);
    setTimeout(() => el.removeEventListener('click', swallow, true), 350);
    const cfg = getCfg();
    const quiet = e.timeStamp - st.lastT > 100; // finger rested before lifting: no flick
    const v = quiet ? 0 : st.v;
    animateTo(cfg.phoneDay
      ? snapTarget({ left: el.scrollLeft, velocity: v, colW: cfg.colW, max: maxLeft() })
      : coastTarget({ left: el.scrollLeft, velocity: v, max: maxLeft() }));
  };
  return { onStart, onMove, onEnd, cancel };
}

// ZNLY-666 R5/R6: the finger auto-scroll strips are a true EDGE_STRIP_PX wide, measured on the part of the scroller that shows times and staff
// (below the sticky header, right of the sticky time gutter), not on the scroller box.
export const EDGE_STRIP_PX = 48;
// Signed speed in px per ms for a finger at `pos` on one axis of the visible area [lo, hi]: 0 outside the strips, rising to `accel` px per 5 ms
// tick at the very edge (negative towards lo, positive towards hi).
export function edgeSpeed(pos, lo, hi, accel, strip = EDGE_STRIP_PX) {
  if (pos == null || hi - lo < 2 * strip) return 0;
  if (pos < lo + strip) return -(accel * Math.min(1, (lo + strip - pos) / strip)) / 5;
  if (pos > hi - strip) return (accel * Math.min(1, (pos - (hi - strip)) / strip)) / 5;
  return 0;
}

// dnd-kit scrolls `acceleration` px per 5 ms tick at the very edge: keep that under one staff column (colW) per 400 ms (= colW / 80 per tick).
export function edgeAcceleration(colW, base = 2) {
  return colW > 0 ? Math.min(base, (0.9 * colW) / 80) : base;
}
