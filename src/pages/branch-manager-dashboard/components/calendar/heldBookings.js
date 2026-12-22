// ZNLY-546: a booking card stays where the user dropped / resized it (at its new length) from the drop until the save is confirmed.
// A "hold" is a patch drawn over the calendar data: refreshes may replace the data underneath (a Realtime or 60 s refresh mid-save) and the
// hold is drawn again on top, so they can never undo the drop. Cancel, a refusal or a failed save drops the hold at once (the card returns);
// a successful save drops it only after a refresh that STARTED after the save landed, so the card never blinks back to the old place.

const toMin = (t) => { const [h, m] = String(t || '').split(':').map(Number); return h * 60 + (m || 0); };
const toHHMM = (mins) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
const shift = (t, d) => (t ? toHHMM(toMin(t) + d) : t);

// Moved (time, day and/or column). A shared booking moves all its people together, each keeping their own offset.
export const movePatch = ({ date, start, end, therapistId, roomId }) => (b) => {
  const delta = toMin(start) - toMin(b.start_time);
  return {
    ...b, date, start_time: start, end_time: end,
    ...(therapistId !== undefined ? { therapist_id: therapistId } : {}),
    ...(roomId !== undefined ? { room_id: roomId } : {}),
    ...(b.booking_therapists?.length ? { booking_therapists: b.booking_therapists.map((bt) => ({ ...bt, start_time: shift(bt.start_time, delta), end_time: shift(bt.end_time, delta) })) } : {}),
  };
};

// Made longer / shorter by dragging its end (ZNLY-407): every end moves by the same minutes (each person keeps their own end offset).
export const extendPatch = ({ deltaMinutes }) => (b) => ({
  ...b, end_time: shift(b.end_time, deltaMinutes),
  ...(b.booking_therapists?.length ? { booking_therapists: b.booking_therapists.map((bt) => ({ ...bt, end_time: shift(bt.end_time, deltaMinutes) })) } : {}),
});

// The people on a booking in the order assign_booking_staff expects: the main person first (position 1 = main), the rest as they are. Raw junction order is not main-first.
export const peopleMainFirst = (raw) => {
  const ids = (raw?.booking_therapists || []).map((bt) => bt.therapist_id);
  return raw?.therapist_id && ids.includes(raw.therapist_id) ? [raw.therapist_id, ...ids.filter((id) => id !== raw.therapist_id)] : ids;
};

// ZNLY-726: who a reschedule/rebook slot click gives the booking to. A therapist column chooses the main person; a room column chooses the room and time only,
// so a reschedule keeps the booking's own main person, booking.therapist (the booking's therapist_id; NOT therapists[0], which is not main-first) (a rebook is a new booking: no person from a room column).
export const slotMainPerson = (slotInfo, source) => slotInfo.colType === 'therapist' ? slotInfo.colId : (source?.isReschedule ? source.booking?.therapist?.id || null : null);

// The end grip changes the BOOKING's length, so it shows only on a card that covers the booking's whole time: a single-person card, or a shared card whose
// own slice equals the booking's (a staggered one is lengthened from the booking panel, ZNLY-707).
export const spansBooking = (card) => !card.isShared
  || ((card.startTime || '').slice(0, 5) === (card._bookingStartTime || '').slice(0, 5) && (card.endTime || '').slice(0, 5) === (card._bookingEndTime || '').slice(0, 5));

// What a swapped-in person takes (migration 507): the replaced person's own slice; the main card's replacement takes the booking's time.
export const swapSlice = (card) => (card._isMainCard
  ? [card._bookingStartTime || card.startTime, card._bookingEndTime || card.endTime]
  : [card.startTime, card.endTime]).map((t) => t.slice(0, 5));

// A shared booking's person swapped (from -> to), or dropped onto someone already on it (from removed).
export const reassignPatch = ({ from, to }) => (b) => {
  const bts = b.booking_therapists || [];
  const next = bts.some((bt) => bt.therapist_id === to)
    ? bts.filter((bt) => bt.therapist_id !== from)
    : bts.map((bt) => (bt.therapist_id === from ? { ...bt, therapist_id: to } : bt));
  return { ...b, booking_therapists: next };
};

// ZNLY-791: ONE step of a combo booking moved. Only that step (by id) is patched: the booking row and the sibling steps stay as they are (dragging a step must not move or hold them).
export const comboLinePatch = ({ itemId, therapistId, start }) => (b) => ({
  ...b,
  booking_combo_items: (b.booking_combo_items || []).map((ci) => {
    if (ci.id !== itemId) return ci;
    const delta = toMin(start) - toMin(ci.start_time);
    return { ...ci, start_time: start, end_time: shift(ci.end_time, delta), ...(therapistId !== undefined ? { therapist_id: therapistId } : {}) };
  }),
});

// The patch the held card wears while the confirm dialog waits. A shared drag changes PEOPLE only (migration 507: the newcomer keeps the replaced
// person's own slice, the time never moves), so it is the reassign alone: p.newStartTime is a person's slice there, not a new booking time.
export const heldPatchFor = (p) => (p.isComboLine
  ? comboLinePatch({ itemId: p.comboItemId, start: p.newStartTime, ...(!p.timeOnly ? { therapistId: p.targetColId === 'unassigned' ? null : p.targetColId } : {}) })
  : p.isSharedReassign
  ? reassignPatch({ from: p.sourceColId, to: p.targetColId })
  : movePatch({
    date: p.newDate, start: p.newStartTime, end: p.newEndTime,
    ...(!p.timeOnly && p.type === 'therapist' ? { therapistId: p.targetColId === 'unassigned' ? null : p.targetColId } : {}),
    ...(!p.timeOnly && p.type === 'room' ? { roomId: p.targetColId === 'unassigned' ? null : p.targetColId } : {}),
  }));

// Resized: one person only (therapistId), or the whole shared booking (every person + the booking row).
export const resizePatch = ({ start, end, therapistId = null }) => (b) => {
  const bts = (b.booking_therapists || []).map((bt) => (therapistId == null || bt.therapist_id === therapistId ? { ...bt, start_time: start, end_time: end } : bt));
  return therapistId == null ? { ...b, start_time: start, end_time: end, booking_therapists: bts } : { ...b, booking_therapists: bts };
};

// holds: Map(key -> { bookingId, patch }). Several holds on one booking apply in the order they were made.
export function applyHolds(data, holds) {
  if (!data?.bookings || !holds?.size) return data;
  const byId = new Map();
  holds.forEach((h) => { if (!byId.has(h.bookingId)) byId.set(h.bookingId, []); byId.get(h.bookingId).push(h.patch); });
  return { ...data, bookings: data.bookings.map((b) => (byId.has(b.id) ? byId.get(b.id).reduce((acc, p) => p(acc), b) : b)) };
}

// The hold store (no React): hold() returns done(ok). settle(startedAt) is called when a fetch that started at `startedAt` has landed.
export function createHoldStore(onChange) {
  const holds = new Map();
  let seq = 0;
  return {
    holds,
    hold(bookingId, patch) {
      const key = ++seq;
      holds.set(key, { bookingId, patch, releaseAfter: null });
      onChange();
      return (ok) => {
        const h = holds.get(key);
        if (!h) return;
        if (ok) h.releaseAfter = Date.now(); else holds.delete(key);
        onChange();
      };
    },
    settle(startedAt) {
      let changed = false;
      holds.forEach((h, key) => { if (h.releaseAfter != null && startedAt > h.releaseAfter) { holds.delete(key); changed = true; } });
      if (changed) onChange();
    },
  };
}
