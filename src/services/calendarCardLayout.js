// ZNLY-271: pure rules for what a calendar booking card shows. No React, no DOM: unit-tested.
import { isNoShow } from './bookingTransformers';

// Fixed display order (ZNLY-487): customer alert, unpaid / partly paid, booked online, first visit, note, package, group, lock.
// A fully PAID tag is the quiet one: it sits after the other flags (before the lock), so a paid card leads with its next flag.
// Each can be switched off per device (Calendar Views → Icons).
export const CARD_ICONS = [
  { key: 'alert', label: 'Customer alert', desc: 'A note on the customer record (allergy, caution)' },
  { key: 'pay', label: 'Payment', desc: 'Filled = paid · half = partly paid · outline-solid = unpaid' },
  { key: 'online', label: 'Booked online', desc: 'Made by the customer on the booking page' },
  { key: 'first', label: 'First visit', desc: "The customer's first booking" },
  { key: 'note', label: 'Booking note', desc: 'A special request on this booking' },
  { key: 'pkg', label: 'Package / voucher', desc: 'Paid from a package, membership or voucher' },
  { key: 'group', label: 'Group', desc: 'Shared booking, with the number of people' },
  { key: 'lock', label: 'Locked', desc: "This booking can't be moved (paid, in progress, started, day closed)" },
];

// Payment modes that mean "this visit was paid from a package / membership / voucher".
export const CREDIT_PAYMENT_MODES = ['SessionPackage', 'Membership', 'VoucherWallet'];

// Card height tiers (px; 72px per hour at default zoom → 15 min = 18px, 30 min = 36px, 45 min = 54px).
export const TINY_BELOW = 34;   // one line: time · name · icons (a 30-min card at 72 px/hour is 36 px: still two lines)
export const SHORT_BELOW = 46;  // two lines: time (+name) + icons / name or service
export const LANE_BELOW = 80; // a card narrower than this (desktop or phone) uses the lane form: time + initials, top icon as a corner badge (mock: ~51 px lane card)
export const NARROW_BELOW = 140; // a card narrower than this (and 2+ lines tall) always gives the name its own line
export const ICON_GAP = 5;      // px between right-hand icons
export const LINE_GAP = 4;      // px between the time, name and icon group on line 1

export function cardTier(height) {
  if (!(height > 0)) return 'full';
  if (height < TINY_BELOW) return 'tiny';
  if (height < SHORT_BELOW) return 'short';
  return 'full';
}

// 'paid' | 'partial' | 'unpaid' | null (null = show nothing).
export function paymentState(booking) {
  const cancelled = isNoShow(booking) || booking.status === 'Cancelled';
  const paid = Number(booking.amountPaid || 0) > 0;
  const raw = booking.paymentStatus;
  const state = raw === 'paid' ? 'paid' : raw === 'partial' ? 'partial' : 'unpaid';
  // A cancelled / no-show booking is not "unpaid": hide the tag unless money was taken.
  if (cancelled && state === 'unpaid' && !paid) return null;
  return state;
}

export function paidWithCredit(booking) {
  return Array.isArray(booking.payments) && booking.payments.some(p => CREDIT_PAYMENT_MODES.includes(p.paymentMode) && Number(p.amount || 0) >= 0);
}

// Every icon that applies to this booking, in the fixed order above, filtered by the device's on/off prefs.
// `lock` = the lockReason() text (or null): the lock is the last, normal icon. Returns [{ key, state?, count?, reason? }]
export function iconsForBooking(booking, enabled = {}, lock = null) {
  const on = (k) => enabled[k] !== false;
  const pay = paymentState(booking);
  const out = [];
  if (on('alert') && booking.customerNotes) out.push({ key: 'alert' });
  if (on('pay') && pay && pay !== 'paid') out.push({ key: 'pay', state: pay });
  if (on('online') && booking.isOnline) out.push({ key: 'online' });
  if (on('first') && booking.isNewCustomer) out.push({ key: 'first' });
  if (on('note') && booking.specialRequests) out.push({ key: 'note' });
  if (on('pkg') && paidWithCredit(booking)) out.push({ key: 'pkg' });
  if (on('group') && booking.sharedCount > 0) out.push({ key: 'group', count: booking.sharedCount });
  if (on('pay') && pay === 'paid') out.push({ key: 'pay', state: 'paid' });
  if (on('lock') && lock) out.push({ key: 'lock', reason: lock });
  return out;
}

// The words for one icon (the "+N" tooltip, the hover card's Flags row). `terms.customer` = the industry's word for a customer.
export function iconWord(icon, terms = {}) {
  switch (icon.key) {
    case 'pay': return icon.state === 'paid' ? 'Paid' : icon.state === 'partial' ? 'Partly paid' : 'Unpaid';
    case 'alert': return `${terms.customer || 'Customer'} alert`;
    case 'online': return 'Booked online';
    case 'first': return 'First visit';
    case 'note': return 'Booking note';
    case 'pkg': return 'Package / voucher';
    case 'group': return `Group of ${icon.count}`;
    case 'person': return 'Private session';
    case 'lock': return icon.reason || 'Locked';
    default: return '';
  }
}

// "+N" tooltip: names exactly what the card could not fit.
export const alsoText = (hidden, terms) => `Also: ${hidden.map((i) => iconWord(i, terms)).join(' · ')}`;

// The name gives way before anything else: full → "First L." → "First" → "F.L." (never below two initials). One word stays as it is.
export function nameForms(name) {
  const p = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (p.length < 2) return [p[0] || '', p[0] || '', p[0] || '', p[0] || ''];
  const f = p[0];
  const l = p[p.length - 1];
  if (!/^\p{L}/u.test(l)) return Array(4).fill(p.join(' ')); // "Room 2" has no surname to shorten
  return [p.join(' '), `${f} ${l[0].toUpperCase()}.`, f, `${f[0].toUpperCase()}.${l[0].toUpperCase()}.`];
}

// Index of the first (widest) candidate that fits `avail`; the last (narrowest) when none does.
export const pickFit = (widths, avail) => { const i = widths.findIndex((w) => w <= avail); return i === -1 ? widths.length - 1 : i; };

// Width of the first k icons plus the "+N" chip when k < all.
export function iconGroupWidth(widths, chipWidth, k, gap = ICON_GAP) {
  const items = widths.slice(0, k);
  let w = items.reduce((s, x) => s + x, 0) + gap * Math.max(0, items.length - 1);
  if (k < widths.length) w += chipWidth + (items.length ? gap : 0);
  return w;
}

// Largest k in [kMin, kCap] whose group fits `avail` (kMin is kept even if it does not).
export function fitIcons({ widths, chipWidth, avail, kMin = 1, kCap = widths.length }) {
  let k = Math.min(kMin, widths.length);
  while (k < kCap && iconGroupWidth(widths, chipWidth, k + 1) <= avail) k += 1;
  return k;
}

// Line 1 of a two-line / full card: time + icons at the right, and the name too when everything fits (and the card is wide enough).
// The time never loses a digit: range ("2:00–2:30pm") → start + am/pm ("2:00pm") → start only ("2:00"). timeWidths = those three widths.
// Returns { timeIdx, k (icons shown, the rest is "+N"), inline (name on line 1) }.
export function planLine1({ lineWidth, timeWidths, nameWidth, iconWidths, chipWidth, allowInline = true }) {
  const n = iconWidths.length;
  for (let ti = 0; ti < timeWidths.length; ti += 1) {
    const tw = timeWidths[ti];
    if (allowInline && ti === 0 && tw + LINE_GAP + nameWidth + (n ? LINE_GAP + iconGroupWidth(iconWidths, chipWidth, n) : 0) <= lineWidth) return { timeIdx: 0, k: n, inline: true, fits: true };
    if (!n) return { timeIdx: 0, k: 0, inline: false, fits: true };
    const avail = lineWidth - tw - LINE_GAP;
    if (iconGroupWidth(iconWidths, chipWidth, 1) <= avail) return { timeIdx: ti, k: fitIcons({ widths: iconWidths, chipWidth, avail }), inline: false, fits: true };
  }
  // Not even time + one icon + ("+N" if more) fits whole: fits=false, the card switches to the lane form instead of clipping a chip.
  return { timeIdx: timeWidths.length - 1, k: 1, inline: false, fits: false };
}

// A finished / cancelled one-line card keeps only a customer alert; everything else folds into "+N". kMin..kCap = icons that may show.
export function tinyIconLimits(icons, hasStatusWord) {
  if (!icons.length) return { kMin: 0, kCap: 0 };
  if (!hasStatusWord) return { kMin: 1, kCap: icons.length };
  const k = icons[0].key === 'alert' ? 1 : 0;
  return { kMin: k, kCap: k };
}

// Line 1 of a one-line card, and of a short (30-min) card: time, status word, name, icons. ONE rule: icons give way before the name does.
// Ladder: full name + all icons → full name + top icon + "+N" → "First L." + all icons → "First L." + top icon + "+N" → "First" + all → "First" + top icon + "+N" → initials + top icon + "+N".
// Each rung shows as many icons as fit (never fewer than kMin). Squeezed past that: the time drops "pm". timeWidths = candidate time widths (widest first);
// nameWidths = nameForms() widths. Returns { timeIdx, nameIdx, k, fits } — fits=false when even initials + top icon + the last time form do not fit
// (a one-line card then takes the squeezed result anyway; a short card falls back to its two-line layout).
export function planTiny({ lineWidth, timeWidths, tagWidth = 0, nameWidths, iconWidths, chipWidth, kMin, kCap }) {
  const n = iconWidths.length;
  const gw = (k) => iconGroupWidth(iconWidths, chipWidth, k);
  const lastNf = nameWidths.length - 1;
  for (let ti = 0; ti < timeWidths.length; ti += 1) {
    const fixed = timeWidths[ti] + LINE_GAP + (tagWidth ? tagWidth + LINE_GAP : 0);
    for (let nf = 0; nf <= lastNf; nf += 1) {
      const room = lineWidth - fixed - nameWidths[nf] - (n ? LINE_GAP : 0);
      if (n === 0) { if (room >= 0) return { timeIdx: ti, nameIdx: nf, k: 0, fits: true }; continue; }
      if (gw(kMin) <= room) return { timeIdx: ti, nameIdx: nf, k: fitIcons({ widths: iconWidths, chipWidth, avail: room, kMin, kCap }), fits: true };
    }
  }
  return { timeIdx: timeWidths.length - 1, nameIdx: lastNf, k: kMin, fits: false };
}

// "· No-show" / "· Cancelled" tag that follows the time, or null.
export function statusTag(booking) {
  if (isNoShow(booking)) return 'No-show';
  if (booking.status === 'Cancelled') return 'Cancelled';
  return null;
}

// Why a card can't be moved, or null. Same rule as canDragBooking (paid / finished / in progress / already started / day closed),
// first match wins. `nowNepal` is a Date in Nepal wall-clock time, injected so it's testable.
const FINISHED_LABEL = { Completed: 'completed', Cancelled: 'cancelled', 'No Show': 'no-show' };
export function lockReason(booking, nowNepal) {
  if (booking.paymentStatus === 'paid') return 'Locked: paid';
  if (FINISHED_LABEL[booking.status]) return `Locked: ${FINISHED_LABEL[booking.status]}`;
  if (booking.status === 'In-Progress') return 'Locked: in progress';
  if (booking.status !== 'Pending' && booking.date && booking.startTime && nowNepal >= new Date(`${booking.date}T${booking.startTime}`)) return 'Locked: already started';
  if (booking.isLocked) return 'Locked: day closed';
  return null;
}

// Full-size cards (>= 46px): which lines fit below line 1, so a line is shown whole or not at all and none overlaps another.
// Claim order: name (own line when tight) > service lines (as many as fit, up to what the text needs) > room (only with its service line).
// Icons are on line 1 (planLine1), so they cost no row here.
export const LINE_PX = { pad: 6, time: 17, name: 17, service: 15.6, room: 14 };
export function planFullCard({ height, nameDown, hasLead, serviceLines, hasRoom }) {
  const rem = height - LINE_PX.pad - LINE_PX.time - (nameDown ? LINE_PX.name : 0);
  const lines = hasLead ? Math.max(0, Math.min(serviceLines, Math.floor(rem / LINE_PX.service))) : 0;
  const showRoom = hasRoom && (!hasLead || lines > 0) && rem - lines * LINE_PX.service >= LINE_PX.room;
  return { serviceLines: lines, showRoom };
}
