// ZNLY-570: the lines of a combo booking (one per bundled service), each with its own start time. Pure, so it is table-tested.
// Rule (ZNLY-791: the per-component timing setting is gone): every step starts when the one before it ends, back to back.
// components: [{ serviceId, componentId, therapistId, roomId, durationMinutes }].
// Returns rows in the shape public_create_combo_booking_items / bookings.combo_items_request take.

/** Minutes from the combo start: [{ start, end }] per component, by the rule above. */
export function comboOffsets(components) {
  let cursor = 0;
  return (components || []).map((c) => {
    const start = cursor;
    const end = start + (Number(c.durationMinutes) || 0);
    cursor = end;
    return { start, end };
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
