const toMin = (t) => { const [h, m] = String(t || '0:0').split(':'); return Number(h) * 60 + Number(m || 0); };

// Pure mapping for fetchAvailabilityDay: a booking's own therapist plus its companion rows, one entry per (booking, therapist).
// companions carry only (booking_id, therapist_id, start_time, end_time); the booking's number/times come from dayBookings.
export function buildAvailabilityDay({ shifts, therapists, dayBookings, companions }) {
  const shiftBy = new Map((shifts || []).map((r) => [r.therapist_id, r]));
  const bookingById = new Map((dayBookings || []).map((b) => [b.id, b]));
  const seen = new Set();
  const bookingsBy = new Map();
  const add = (therapistId, id, number, start, end) => {
    const key = `${id}:${therapistId}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (!bookingsBy.has(therapistId)) bookingsBy.set(therapistId, []);
    bookingsBy.get(therapistId).push({ id, number, startMin: toMin(start), endMin: toMin(end) });
  };
  (dayBookings || []).filter((b) => b.therapist_id != null)
    .forEach((b) => add(b.therapist_id, b.id, b.booking_number, b.start_time, b.end_time));
  (companions || []).forEach((r) => {
    const b = bookingById.get(r.booking_id);
    if (!b) return;
    add(r.therapist_id, r.booking_id, b.booking_number, r.start_time || b.start_time, r.end_time || b.end_time);
  });
  return {
    therapists: (therapists || []).map((t) => ({
      id: t.id, name: t.name, shiftDay: shiftBy.get(t.id) || null, bookings: bookingsBy.get(t.id) || [],
    })),
  };
}
