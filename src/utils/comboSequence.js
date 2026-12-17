// ZNLY-791: a combo is created by choosing only the ORDER of its steps. Steps run back to back from the start time, unassigned (staff and room are set
// afterwards by dragging a step on the calendar), so the booking's length is the sum of the step durations. Pure; the online flow keeps comboLines.js.
// components: [{ componentId, serviceId, durationMinutes, therapistId? }] in the chosen order. A therapistId already on a step is kept (the booking-level
// staff the person picked, for a step they do); otherwise null.
const startMin = (startTime) => { const [h, m] = String(startTime).split(':').map(Number); return h * 60 + m; };

// True when the steps do not all end before 24:00 on the start date. The server (compute_combo_item_datetimes) refuses a step that ends at or after midnight
// (end_time <= start_time), but a step that STARTS after midnight would wrap onto the same date unnoticed, so the form and the submit refuse it first.
export function runsPastMidnight(components, startTime) {
  const total = (components || []).reduce((n, c) => n + (Number(c.durationMinutes) || 0), 0);
  return (components || []).length > 0 && startMin(startTime) + total >= 1440;
}

export function layoutSequential(components, startTime, date) {
  if (runsPastMidnight(components, startTime)) throw new Error('BOOKING_CROSSES_MIDNIGHT: this combo would run past midnight, so it needs an earlier start time.');
  let cursor = startMin(startTime);
  return (components || []).map((c, index) => {
    const at = cursor;
    cursor += Number(c.durationMinutes) || 0;
    return {
      component_id: c.componentId || null,
      service_id: c.serviceId,
      therapist_id: c.therapistId || null,
      room_id: null,
      display_order: index,
      ...(date ? { date } : {}),
      start_time: `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}:00`,
    };
  });
}

// Move the step at `index` up (-1) or down (+1); a move off either end changes nothing.
export function moveStep(list, index, by) {
  const to = index + by;
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}
