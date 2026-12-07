// ZNLY-526: does a realtime booking event need the "This day is closed" re-check (a HEAD count of today's locked bookings)?
// Only when the row is (or was) on today's Nepal date, or its lock flag changed. An event that names no date at all (a DELETE carries only the id) is
// re-checked: fail safe. `today` = the spa's YYYY-MM-DD (nepalToday()).
export function needsDayLockRecheck(payload, today) {
  const n = payload?.new || {};
  const o = payload?.old || {};
  const day = (v) => (v ? String(v).slice(0, 10) : null);
  if (!day(n.date) && !day(o.date)) return true;
  if (day(n.date) === today || day(o.date) === today) return true;
  return n.is_locked !== undefined && o.is_locked !== undefined && n.is_locked !== o.is_locked;
}
