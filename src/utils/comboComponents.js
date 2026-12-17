// ZNLY-791: the combo service page keeps each step's stored defaults (timing / same staff / same room) in its state so a save writes them back
// unchanged, although the page no longer shows controls for them (the booking panel assigns each step itself).

// Rows from fetchServiceComboComponents -> page state. Values are copied as stored, never normalised.
export const toComboState = (rows) => (rows || []).map((c) => ({
  serviceId: c.serviceId, defaultTiming: c.defaultTiming, defaultSameStaff: c.defaultSameStaff, defaultSameRoom: c.defaultSameRoom,
}));

// A step added on the page starts with the defaults the database column defaults use.
export const newComboComponent = (serviceId) => ({ serviceId, defaultTiming: 'sequential', defaultSameStaff: true, defaultSameRoom: true });
