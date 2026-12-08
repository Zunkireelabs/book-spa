// ZNLY-570: the lines of a combo booking (one per bundled service), each with its own start time. Pure, so it is table-tested.
// Rule (same as the Service Detail preview): a 'concurrent' component starts with the previous one; any other starts once everything
// so far has finished. components: [{ serviceId, componentId, defaultTiming, therapistId, roomId, durationMinutes }].
// Returns rows in the shape public_create_combo_booking_items / bookings.combo_items_request take.
export function comboLineItems({ components, date, startTime, roomId = null }) {
  const [startH, startM] = String(startTime).split(':').map(Number);
  let cursor = 0;
  let previousStart = 0;
  return (components || []).map((c, index) => {
    const offset = c.defaultTiming === 'concurrent' ? previousStart : cursor;
    cursor = Math.max(cursor, offset + (Number(c.durationMinutes) || 0));
    previousStart = offset;
    const total = startH * 60 + startM + offset;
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
