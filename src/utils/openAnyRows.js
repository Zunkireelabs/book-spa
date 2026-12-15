// Several services are booked back to back as one block: the shared slot maths needs ONE service carrying the summed duration,
// and the exact "Any" day read (public_get_open_any_times) needs every service, in pick order (ZNLY-748 F1).
export function visitService(selectedServices = [], totalMinutes = 0) {
  if (selectedServices.length === 0) return null;
  return {
    ...selectedServices[0],
    name: selectedServices.length > 1 ? `${selectedServices.length} services` : selectedServices[0].name,
    durationMinutes: totalMinutes,
    duration_minutes: totalMinutes,
    serviceIds: selectedServices.map((s) => s.id),
  };
}

// The rows for the Any day read: one per service, each with the gender preference when it is 'male' or 'female'.
export function openAnyRows(service, genderPreference) {
  const gp = genderPreference === 'male' || genderPreference === 'female' ? genderPreference : null;
  return (service.serviceIds || [service.id]).map((id) => ({ service_id: id, ...(gp ? { gender_preference: gp } : {}) }));
}

// True when the exact Any answer for that day is in and leaves the selected time out (the half-hour estimate offered it first): clear the pick.
export function rejectedByExact(exactByDate, date, time) {
  const open = exactByDate?.[date];
  return !!(time && open && !open.has(time));
}
