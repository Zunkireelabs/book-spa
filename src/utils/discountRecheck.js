// ZNLY-526: does a realtime booking event change the header's pending-discount list? bookings keeps the default replica identity, so
// `old` carries only the id: the event matters when the row is pending now, or it is a row the list already shows (approved, declined, deleted).
export function needsDiscountReload(payload, shownBookingIds) {
  if (payload?.new?.discount_status === 'pending') return true;
  const id = payload?.new?.id || payload?.old?.id;
  return !!id && shownBookingIds.has(id);
}
