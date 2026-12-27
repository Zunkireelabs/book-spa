// ZNLY-365: what each room looks like for the chosen time, for the shared RoomPickRow list.
//   free = room (or a place in it) is open for the whole service   few = some places taken (rooms with capacity > 1)   full = nothing left.
// A full room says when it is free again ("free from 2:00 pm"). Pure, so it is table-tested.
import { formatClockNow } from './clockTime';

const toMin = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
// Places in a room: exactly api.getRoomCapacity (the rooms.capacity column, default 1), which is what the server and the DB trigger count with.
// The amenity text ("2 Beds") is only a label and is never used for counting.
export const capacityOf = (room) => room?.capacity ?? 1;
// The server's check counts every status except Cancelled and No Show (a Completed booking still holds its room).
const IDLE = new Set(['cancelled', 'no show']);

// Windows per room on `date`, the same rule the server counts (_room_places_used, migration 484): a booking's own room_id, plus each
// companion's own room (booking_therapists.room_id) using that row's times, else the booking's; a combo line holds its room for its own
// window, and a booking with lines in a room counts through them instead of its own row there. Raw calendar bookings: snake_case, HH:MM:SS.
const roomWindows = (bookings, date) => {
  const byRoom = new Map();
  const add = (room, s, e, whole = false) => { if (!byRoom.has(room)) byRoom.set(room, []); byRoom.get(room).push([s, e, whole]); };
  for (const b of bookings || []) {
    if (b.date !== date || IDLE.has(String(b.status || '').toLowerCase())) continue;
    const s = toMin(b.start_time);
    if (s == null) continue;
    const e = toMin(b.end_time) ?? s + 60;
    const lines = (b.booking_combo_items || []).filter((l) => l.room_id && toMin(l.start_time) != null);
    if (b.room_id && !lines.some((l) => l.room_id === b.room_id)) add(b.room_id, s, e, b.whole_room);
    for (const l of lines) add(l.room_id, toMin(l.start_time), toMin(l.end_time) ?? e);
    for (const bt of b.booking_therapists || []) {
      if (!bt.room_id) continue;
      const bs = toMin(bt.start_time) ?? s;
      const be = toMin(bt.end_time) ?? e;
      add(bt.room_id, bs, be);
    }
  }
  return byRoom;
};
// A class (`whole_room`, see classBusy.js) takes every place.
const used = (wins, s, e) => (wins || []).reduce((n, [ws, we, whole]) => (s < we && e > ws ? n + (whole ? Infinity : 1) : n), 0);

export function roomStates({ rooms, bookings, date, startTime, durationMin, minCapacity = 0 }) {
  const s = toMin(startTime);
  const list = (rooms || []).filter((r) => capacityOf(r) >= minCapacity);
  if (!date || s == null) return list.map((r) => ({ room: r, capacity: capacityOf(r), state: null, used: 0, remaining: capacityOf(r), freeFrom: null }));
  const dur = durationMin || 60;
  const e = s + dur;
  const wins = roomWindows(bookings, date);
  return list.map((r) => {
    const cap = capacityOf(r);
    const w = wins.get(r.id);
    const u = used(w, s, e);
    const remaining = Math.max(cap - u, 0);
    let state = 'free';
    let freeFrom = null;
    if (remaining === 0) {
      state = 'full';
      const ends = [...new Set((w || []).filter(([, we]) => we > s).map(([, we]) => we))].sort((a, b) => a - b);
      const t = ends.find((end) => used(w, end, end + dur) < cap);
      freeFrom = t == null ? null : `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
    } else if (cap > 1 && u > 0) state = 'few';
    return { room: r, capacity: cap, state, used: u, remaining, freeFrom };
  });
}

// "4 of 6 rooms free at this time" for the closed "Any available" row; '' when no time is picked yet.
export function anyAvailableLine(states, roomWord = 'room') {
  if (!states.length || states[0].state == null) return '';
  const free = states.filter((x) => x.state !== 'full').length;
  return `${free} of ${states.length} ${roomWord}s free at this time`;
}

export const statusText = (st) => {
  if (st.state === 'full') return st.freeFrom ? `Full · free from ${formatClockNow(st.freeFrom)}` : 'Full';
  if (st.state === 'few') return `${st.remaining} of ${st.capacity} places left`;
  if (st.state === 'free') return 'Free';
  return '';
};
