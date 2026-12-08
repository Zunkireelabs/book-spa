import { NEPAL_TZ, nepalToday } from '../../../../utils/nepalTime';
// Pure date/time helpers shared by the calendar orchestrator, the grid and the quick-create panel.

export function toLocalISO(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function todayStr() {
  return nepalToday(); // the spa's day, not the device's
}

// Local-time date math. We can't use toISOString here: in Nepal (UTC+5:45)
// local midnight is the previous UTC day, so toISOString().split('T')[0]
// strips off the day-increment we just applied.
export function addDays(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + days);
  return toLocalISO(d);
}

// Local-time month math; clamps to the last day of the target month (Jan 31 + 1 month -> Feb 28).
export function addMonths(dateStr, months) {
  const d = new Date(dateStr + 'T00:00:00');
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, lastDay));
  return toLocalISO(d);
}

// Nepal-business-timezone date ("YYYY-MM-DD") + time-of-day ("HH:MM") for an ISO instant,
// regardless of the viewer's own browser timezone.
export function toKathmanduParts(isoString) {
  if (!isoString) return null;
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return null;
  return {
    date: d.toLocaleDateString('en-CA', { timeZone: NEPAL_TZ }),
    time: d.toLocaleTimeString('en-GB', { timeZone: NEPAL_TZ, hour: '2-digit', minute: '2-digit', hour12: false }),
  };
}

// First day of the week (0 = Sunday, Nepal's week). The grid and the mini month picker both read this so they never drift.
export const WEEK_START = 0;

// Week start for a date, as a local-date string.
export function startOfWeek(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  return addDays(dateStr, -((d.getDay() - WEEK_START + 7) % 7));
}

// First/last of the month, padded out to full Sunday-start weeks so a month grid never shows a partial row.
export function getMonthGridRange(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  const firstOfMonth = toLocalISO(new Date(d.getFullYear(), d.getMonth(), 1));
  const lastOfMonth = toLocalISO(new Date(d.getFullYear(), d.getMonth() + 1, 0));
  return { start: startOfWeek(firstOfMonth), end: addDays(startOfWeek(lastOfMonth), 6) };
}

export function getDateRange(dateStr, viewMode) {
  if (viewMode === '4day') {
    return { start: dateStr, end: addDays(dateStr, 3) };
  }
  if (viewMode === 'week') {
    const start = startOfWeek(dateStr);
    return { start, end: addDays(start, 6) };
  }
  if (viewMode === 'month') return getMonthGridRange(dateStr);
  return { start: dateStr, end: dateStr };
}

// ZNLY-554: the one range title for both calendar headers, built from getDateRange so it always names the first and last column.
// withYear: the desktop toolbar adds the year; the phone header leaves it off to fit one row.
export function formatRangeTitle(dateStr, viewMode, { withYear = true } = {}) {
  const fmt = (s, opts) => new Date(s + 'T00:00:00').toLocaleDateString('en-GB', opts);
  const year = withYear ? 'numeric' : undefined;
  if (viewMode === 'month') return new Date(dateStr + 'T00:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  if (viewMode === '4day' || viewMode === 'week') {
    const { start, end } = getDateRange(dateStr, viewMode);
    return `${fmt(start, { day: 'numeric', month: 'short' })} – ${fmt(end, { day: 'numeric', month: 'short', year })}`;
  }
  return fmt(dateStr, { weekday: 'short', day: 'numeric', month: 'short', year }).replace(',', '');
}

export function getStepDays(viewMode) {
  if (viewMode === '4day') return 4;
  if (viewMode === 'week') return 7;
  return 1;
}

export function formatTimeFromSlot(hour, minute) {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

// ZNLY-516: a booking's length is its own start→end (a resized card keeps its length); the service's default only when there is no end.
export function bookingLengthMinutes(booking) {
  const [sh, sm] = (booking?.startTime || '').split(':').map(Number);
  const [eh, em] = (booking?.endTime || '').split(':').map(Number);
  const own = (eh * 60 + em) - (sh * 60 + sm);
  return own > 0 ? own : (booking?.serviceDuration || 60);
}

// ZNLY-537: a day column (4-day / week view, id 'all') carries no staff or room: a drop there keeps the item's own column; 'all' is never an id.
export const DAY_COLUMN_ID = 'all';
export function dropColumnId(targetColId, sourceColId) {
  if (targetColId === DAY_COLUMN_ID) return sourceColId || 'unassigned';
  return targetColId || 'unassigned';
}

export function calculateEndTime(startHour, startMinute, durationMinutes) {
  const totalMinutes = startHour * 60 + startMinute + (durationMinutes || 60);
  const endHour = Math.floor(totalMinutes / 60);
  const endMinute = totalMinutes % 60;
  return `${String(endHour).padStart(2, '0')}:${String(endMinute).padStart(2, '0')}`;
}

