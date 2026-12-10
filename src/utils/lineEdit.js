// ZNLY-615: the maths of "edit a checkout line" (team member + price), for the sheet's live notes. The server (edit_checkout_line,
// migration 492) works the same numbers out again and is the one that decides; this only explains before Apply.
import { DISCOUNT_LIMITS } from '../services/discountLimits';

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

// The reason chips follow the direction of the change (owner, 10 Dec): a lowered price never offers "Upgrade". The server accepts any text.
export const RAISE_REASONS = ['Extra service', 'Upgrade', 'Agreed price', 'Other…'];
export const LOWER_REASONS = ['Regular customer', 'Shorter session', 'Service issue', 'Agreed price', 'Other…'];
export const STAFF_REASONS = ['Swapped on the day', 'Covered for a colleague', 'Other…'];

/** The chips for a change: price up -> raise reasons, price down (or over the limit) -> lower reasons, staff only -> staff reasons. */
export const reasonChipsFor = ({ kind, priceChanged }) => (!priceChanged ? STAFF_REASONS : kind === 'up' ? RAISE_REASONS : LOWER_REASONS);
/** A picked chip survives only if the current direction still offers it (raise -> lower clears a stale "Upgrade"). */
export const keepReason = (picked, chips) => (picked && chips.includes(picked) ? picked : '');

// The price the edit is measured against: what the last edit measured against while nothing has repriced the booking since, else its base price.
export const bookedPriceOf = (base, lastEdit) =>
  lastEdit && Number(lastEdit.new_base) === Number(base) ? Number(lastEdit.booked_price) : Number(base);

/** What the typed price means. kind: same | up | down | blocked | below_paid | invalid */
export function priceVerdict({ booked, price, role, paid = 0 }) {
  const p = Number(price); const b = Number(booked);
  if (price === '' || price == null || !Number.isFinite(p) || p < 0) return { kind: 'invalid' };
  if (p < Number(paid)) return { kind: 'below_paid', paid: Number(paid) };
  if (p === b) return { kind: 'same', diff: 0 };
  if (p > b) return { kind: 'up', diff: r2(p - b) };
  const limit = DISCOUNT_LIMITS[role] ?? 0;
  const maxLower = r2(b * limit);
  const diff = r2(b - p);
  return diff > maxLower + 1e-9 ? { kind: 'blocked', diff, maxLower, pct: Math.round(limit * 100) } : { kind: 'down', diff, maxLower };
}

// A reason is needed when the price differs from the booked price, or a busy / off-shift override is used.
export const needsReason = ({ kind, override }) => kind === 'up' || kind === 'down' || kind === 'blocked' || !!override;

/** A raised package: every share by the same %, the rounding remainder on the LAST share, so the shares add up to the new price. */
export function scaleShares(shares, oldTotal, newTotal) {
  const scaled = shares.map((s) => r2((Number(s) * Number(newTotal)) / Number(oldTotal)));
  if (scaled.length) scaled[scaled.length - 1] = r2(scaled[scaled.length - 1] + (Number(newTotal) - scaled.reduce((a, b) => a + b, 0)));
  return scaled;
}
