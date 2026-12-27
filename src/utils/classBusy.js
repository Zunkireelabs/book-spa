// Fitness: classes as raw day bookings, so every free / busy list (staffFit.js, roomPick.js) counts them. `bookings` itself comes back when
// there are no classes. Never draw or count these rows as bookings.
export function withClassBusy(bookings, classes) {
  const held = (classes || []).filter((c) => c.status !== 'cancelled');
  if (!held.length) return bookings || [];
  return [...(bookings || []), ...held.map((c) => ({
    id: `class-${c.id}`, date: c.date, start_time: c.start_time, end_time: c.end_time, status: 'Confirmed',
    therapist_id: c.therapist_id, room_id: c.room_id, whole_room: true, customer_name: c.name,
  }))];
}
