// Axis-lock maths for the calendar scroller (ZNLY-302). Pure helpers, unit-tested. Touch axis lock is native since ZNLY-696 (nested scrollers).

export const HORIZONTAL_BIAS = 1.2;  // horizontal only when |dx| > 1.2 * |dy|
export const WHEEL_IDLE_MS = 120;    // a gap this long ends a wheel / trackpad burst
export const WHEEL_LOCK_PX = 6;      // accumulated travel before a wheel burst commits to an axis
export const DIAGONAL_RATIO = 0.3;   // a wheel event is "diagonal" (and gets intercepted) only when minor/major is above this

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

// ZNLY-696 Lock B: on a touch screen the grid is two native scrollers (outer = sideways, inner = up/down); on a mouse screen they are one
// element. These two write to the right one(s). With one element a single call keeps a smooth scroll in one piece.
export function scrollGridBy(outer, inner, dx, dy, behavior) {
  if (outer === inner) { if (dx || dy) outer.scrollBy({ left: dx, top: dy, behavior }); return; }
  if (dx) outer.scrollBy({ left: dx, behavior });
  if (dy) inner.scrollBy({ top: dy, behavior });
}
export function scrollGridTo(outer, inner, left, top, behavior) {
  if (outer === inner) { outer.scrollTo({ left, top, behavior }); return; }
  outer.scrollTo({ left, behavior });
  inner.scrollTo({ top, behavior });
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
