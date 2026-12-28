// Pure rules for group classes on the calendar (fitness studios). No React, no requests.
import { formatClockRange } from '../../../../utils/clockTime';
import { addDays, nepalNow } from '../../../../utils/nepalTime';
import { dropColumnId, formatTimeFromSlot } from './calendarDates';

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// The days shown at once when picking a class to book someone into.
export const CLASS_DAYS = 14;
export const firstName = (name) => String(name || '').split(' ')[0];
export const roomOption = (r) => ({ value: r.id, label: r.capacity > 0 ? `${r.name} · holds ${r.capacity}` : r.name });
export const weekdayOf = (ymd) => new Date(`${ymd}T00:00:00Z`).getUTCDay();
export const hm = (t) => String(t || '').slice(0, 5);
export const toMinutes = (t) => { const [h, m] = hm(t).split(':').map(Number); return h * 60 + m; };
export const fromMinutes = (n) => formatTimeFromSlot(Math.floor(n / 60), n % 60);

export const canManageClasses = (role) => role === 'manager' || role === 'admin';

// The "Add" menu, fitness only (undefined = this login or business has no such menu). An item the login may not use is left out.
export function classAddOptions({ isFitness, role, overall, book, addClass, sellPack }) {
  if (!isFitness || role === 'admin_viewer' || overall) return undefined;
  return [
    { key: 'booking', label: 'Booking', icon: 'UserPlus', run: book },
    ...(canManageClasses(role) ? [{ key: 'class', label: 'Class', icon: 'CalendarPlus', run: addClass }, { key: 'pack', label: 'Sell pack', icon: 'Layers', run: sellPack }] : []),
  ];
}

const stamp = (date, time) => `${date} ${hm(time)}`;
export const hasStarted = (date, time, now = nepalNow()) => stamp(date, time) <= stamp(now.today, now.hm);

// Cancelled classes stay on the calendar with their reason; only a stopped run is left out.
export const shownClasses = (list) => list.filter((c) => !(c.status === 'cancelled' && c.cancel_reason === 'Class stopped'));

// What the card says. `status` is the booking-status colour it borrows, so a class reads like the bookings around it.
export function classState(cls, now = nepalNow()) {
  if (cls.status === 'cancelled') return { key: 'cancelled', label: 'Cancelled', status: 'Cancelled' };
  if (cls.status === 'closed') return { key: 'closed', label: 'Closed', status: 'Completed' };
  if (hasStarted(cls.date, cls.end_time, now)) return { key: 'attendance', label: 'Take attendance', status: 'Pending' };
  if (hasStarted(cls.date, cls.start_time, now)) return { key: 'now', label: 'Now', status: 'In-Progress' };
  if (cls.booked >= cls.spots) return { key: 'full', label: 'Full', status: 'Confirmed' };
  return { key: 'open', label: '', status: 'Confirmed' };
}

export const canDragClass = (cls, role, now = nepalNow()) =>
  canManageClasses(role) && cls.status === 'open' && !hasStarted(cls.date, cls.start_time, now);

// Where a dragged class would go. null = nothing changes; { error } = refused at once; { change } = ask before writing.
// drawnColId is the column the card was drawn in; slot is where it was dropped.
export function classDrop(cls, drawnColId, slot, columnMode, rooms = [], now = nepalNow()) {
  const target = dropColumnId(slot.colId, drawnColId);
  let { therapist_id: therapistId, room_id: roomId } = cls;
  if (slot.colId !== 'all' && target !== drawnColId) {
    if (target === 'unassigned') return { error: `A class needs ${columnMode === 'room' ? 'a studio' : 'an instructor'}.` };
    if (columnMode === 'room') roomId = target; else therapistId = target;
  }
  const start = formatTimeFromSlot(slot.hour, slot.minute);
  if (slot.day === cls.date && start === hm(cls.start_time) && therapistId === cls.therapist_id && roomId === cls.room_id) return null;
  if (hasStarted(slot.day, start, now)) return { error: 'That time has passed.' };
  if (toMinutes(start) + cls.minutes >= 24 * 60) return { error: 'A class cannot run past midnight.' };
  const room = roomId !== cls.room_id ? rooms.find((r) => r.id === roomId) : null;
  if (room?.capacity != null && cls.spots > room.capacity) {
    return { error: `${room.name} holds ${room.capacity}, and this class has ${cls.spots} spots.` };
  }
  return { change: { date: slot.day, start, therapistId, roomId } };
}

// The class as a grid item, beside bookings. `_colId` is where it was drawn (drag needs it back).
export function classItem(cls, colId) {
  return {
    isClass: true, id: cls.id, date: cls.date, startTime: cls.start_time, endTime: cls.end_time, status: cls.status,
    serviceName: cls.name, serviceCategory: cls.category, createdAt: null, _colId: colId, cls,
  };
}

// Weekly dates the form would create, from `startsOn`. A class today whose time has passed starts on the next date.
export function weeklyDates({ weekdays, startsOn, start, count = null, endsOn = null }, now = nepalNow()) {
  const out = [];
  if (!weekdays.length || !startsOn) return out;
  const limit = endsOn || addDays(startsOn, 365);
  for (let d = startsOn; d <= limit && (count == null || out.length < count); d = addDays(d, 1)) {
    if (weekdays.includes(weekdayOf(d)) && !(start && hasStarted(d, start, now))) out.push(d);
  }
  return out;
}

// ── The people of a class (rows of get_class) ──
export const isBooked = (p) => p.status !== 'Cancelled' && p.status !== 'No Show';

// Someone added after the start is here already, until staff untick them.
export const isHere = (p, ticks) => ticks[p.booking_id] ?? p.added_after_start;

export function attendance(people, ticks) {
  const booked = people.filter(isBooked);
  const came = booked.filter((p) => isHere(p, ticks)).map((p) => p.booking_id);
  return { came, noShow: booked.length - came.length };
}

// Who still has to pay. Prices are null for logins that may not see them; a no-show or cancelled person owes nothing.
export function stillToPay(people) {
  const owing = people.filter((p) => isBooked(p) && p.due > 0);
  return { count: owing.length, total: owing.reduce((n, p) => n + Number(p.due), 0) };
}

export function personState(p) {
  if (p.status === 'Completed') return 'came';
  if (p.status === 'Cancelled') return p.pack && p.reason === 'Late cancellation' ? 'late' : 'cancelled'; // late on a pack: the class stays used
  if (p.status === 'No Show') return p.reason === 'Late cancellation' ? 'late' : 'noshow';
  return null;
}

// Why nobody can be added now; '' = they can.
export function whyNoAdd(cls, now = nepalNow()) {
  if (cls.status === 'cancelled') return 'This class is cancelled, so no one can be added.';
  if (cls.status === 'closed') return 'This class is closed, so no one can be added.';
  if (cls.day_closed) return 'This day is closed, so no one can be added.';
  if (cls.booked >= cls.spots) return `This class is full.${hasStarted(cls.date, cls.start_time, now) ? ' No one else can be added.' : ' Cancel someone to free a spot.'}`;
  return '';
}

// What the classes left of a full course cost, in whole rupees. '' for a login that may not see prices.
export const suggestedCoursePrice = ({ price, left, total }) => (price == null ? '' : String(Math.min(price, Math.round((price * left) / total))));

// Today's classes that have ended and are not closed yet.
export const needAttendance = (list, now = nepalNow()) => list.filter((c) => c.date === now.today && c.status === 'open' && hasStarted(c.date, c.end_time, now));

// The database writes why a date is not free in 24h ("Asha teaches Mat Pilates 19:00–20:00"); staff see it in their own clock.
export const reasonInClock = (reason, use24h) => reason.replace(/(\d{2}:\d{2})–(\d{2}:\d{2})/g, (_, a, b) => formatClockRange(a, b, use24h));
