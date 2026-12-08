// ZNLY-570: the lines of a combo booking (one per bundled service), each with its own start time. Pure, so it is table-tested.
// Rule (same as the Service Detail preview): a 'concurrent' component starts with the previous one; any other starts once everything
// so far has finished. components: [{ serviceId, componentId, defaultTiming, therapistId, inherited, roomId, durationMinutes }].
// Returns rows in the shape public_create_combo_booking_items / bookings.combo_items_request take.

/** Minutes from the combo start: [{ start, end }] per component, by the rule above. */
export function comboOffsets(components) {
  let cursor = 0;
  let previousStart = 0;
  return (components || []).map((c) => {
    const start = c.defaultTiming === 'concurrent' ? previousStart : cursor;
    const end = start + (Number(c.durationMinutes) || 0);
    cursor = Math.max(cursor, end);
    previousStart = start;
    return { start, end };
  });
}

// ZNLY-582: the one rule for staff a line INHERITS (a "same staff" component takes the booking's staff). An inherited staff can't take
// a line they don't do ('not_eligible', when eligibleFor is known), or a line that overlaps an earlier line of this combo they are
// already on ('clash'), unless the booking allows overlap. A staff picked for the line itself (inherited: false) is not judged here:
// a clash there is the picker's to show. Returns one problem per component (null = fine). Quick Create turns a problem into a staff
// pick for that step; public_create_combo_booking_items (migration 482) refuses with COMBO_STAFF_CLASH / COMBO_STAFF_NOT_ELIGIBLE.
// supabase/tests/znly-582.sql and comboLines.test.js prove the same cases (K1..K5).
export function comboInheritProblems(components, { allowOverlap = false, eligibleFor = null } = {}) {
  const slots = comboOffsets(components);
  return (components || []).map((c, i) => {
    const id = c.therapistId || null;
    if (!id || !c.inherited) return null;
    if (eligibleFor && eligibleFor(id, c.serviceId) === false) return 'not_eligible';
    const clash = !allowOverlap && (components || []).some((o, j) => j < i && (o.therapistId || null) === id
      && slots[j].start < slots[i].end && slots[i].start < slots[j].end);
    return clash ? 'clash' : null;
  });
}

export function comboLineItems({ components, date, startTime, roomId = null }) {
  const [startH, startM] = String(startTime).split(':').map(Number);
  const slots = comboOffsets(components);
  return (components || []).map((c, index) => {
    const total = startH * 60 + startM + slots[index].start;
    return {
      component_id: c.componentId || null,
      service_id: c.serviceId,
      therapist_id: c.therapistId || null,
      room_id: c.roomId || roomId || null,
      display_order: index,
      date,
      start_time: `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}:00`,
    };
  });
}
