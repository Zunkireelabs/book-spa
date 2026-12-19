// ZNLY-791 (migration 526): a combo is its services in an order; the per-step timing / staff / room settings no longer exist. The service page keeps
// the list as [{ serviceId }] in step order, and a save writes the array position as the order.

// Rows from fetchServiceComboComponents (any order) -> page state, in step order.
export const toComboState = (rows) => [...(rows || [])]
  .sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0))
  .map((c) => ({ serviceId: c.serviceId }));

export const newComboComponent = (serviceId) => ({ serviceId });
