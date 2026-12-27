// Pure rules for group classes on the calendar (fitness studios). No React, no requests.
import { addDays, nepalNow } from '../../../../utils/nepalTime';
import { dropColumnId, formatTimeFromSlot } from './calendarDates';

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const weekdayOf = (ymd) => new Date(`${ymd}T00:00:00Z`).getUTCDay();
export const hm = (t) => String(t || '').slice(0, 5);
export const toMinutes = (t) => { const [h, m] = hm(t).split(':').map(Number); return h * 60 + m; };
export const fromMinutes = (n) => formatTimeFromSlot(Math.floor(n / 60), n % 60);

export const canManageClasses = (role) => role === 'manager' || role === 'admin';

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
