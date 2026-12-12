// ZNLY-666 R6: a finger held on a card that cannot be moved says why, once. The timer id and the start point live in separate fields
// (the id is a number in a browser: a property cannot be set on it, which crashed the hold).
export function createRefuseHold({ ms, slop = 8 }) {
  const h = { timer: null, x: 0, y: 0 };
  const cancel = () => { clearTimeout(h.timer); h.timer = null; };
  return {
    start(x, y, fire) { cancel(); h.x = x; h.y = y; h.timer = setTimeout(() => { h.timer = null; fire(); }, ms); },
    move(x, y) { if (h.timer && Math.hypot(x - h.x, y - h.y) > slop) cancel(); },
    cancel,
  };
}
