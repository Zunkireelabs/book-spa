import { nepalToday, nepalLocalDate } from '../utils/nepalTime';
// Convert "HH:MM" or "HH:MM:SS" to 12h format
export function to12h(timeStr) {
  if (!timeStr) return '';
  const [h, m] = timeStr.split(':').map(Number);
  const period = h >= 12 ? 'pm' : 'am';
  const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

// ZNLY-275: a booking for a later day (Nepal time) can't be Started, Completed or marked No Show (DB trigger, migration 403).
// Returns the plain sentence staff see, or null when the booking is for today or earlier. `action`: 'start' | 'complete' | 'noshow'.
export { nepalToday }; // the one implementation lives in utils/nepalTime
export function futureBookingMessage(date, action = 'start', now = new Date()) {
  const d = String(date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d <= nepalToday(now)) return null;
  const label = new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '');
  const verb = action === 'complete' ? 'complete it now' : action === 'noshow' ? 'mark it as no-show' : 'start it now';
  return `This booking is for ${label}. Move it to today to ${verb}.`;
}

export function formatNPR(amount) {
  return `NPR ${Number(amount).toLocaleString('en-IN')}`;
}

// price_type = 'calendar_only' (migration-323) is priced internally — staff see
// the amount, a customer booking online never does, per the user's "hide it
// completely". Null here means genuinely nothing to show, not zero: every
// cart/summary/confirmation screen in the customer booking flow must call this
// instead of reading service.price_npr/effective_price_npr directly, or a
// price hidden on the service list reappears one step later in the cart.
//
// The ONE implementation of customer-facing price display — previously
// ServicesSection.jsx (the service list) had its own correct version of this
// (servicePriceLabel, handling tiered/free/no_default) while this function
// didn't, so a tiered service showed its real range on the list and then the
// Unassigned rate — a number the customer might not actually be charged — in
// the cart one step later. ServicesSection now imports this instead of
// keeping its own copy.
//
// Returns a STRING label (or null), never a bare number: a tiered service has
// no single price until a specific therapist is known, so unresolved tiered
// is a range ("NPR 1,200 - 8,600"), not a number. Callers that need an actual
// amount to sum into a total must resolve the therapist-specific price first
// (fetchServicePriceForTherapist / service_price_for_therapist) — see
// src/hooks/useCustomerServicePricing.js, which wraps exactly that resolution
// for the cart/confirmation screens that show a total.
export function customerFacingServicePriceLabel(service) {
  if (!service || service.price_type === 'calendar_only') return null;
  if (service.price_type === 'free') return 'Free';
  if (service.price_type === 'no_default') return null;
  if (service.is_combo && (service.effective_price_npr ?? service.price_npr) == null) return null; // ZNLY-611: a combo with no steps has no price
  if (service.price_type === 'tiered') {
    if (service.min_price == null || service.max_price == null) return null;
    return Number(service.min_price) === Number(service.max_price)
      ? formatNPR(service.min_price)
      : `NPR ${Number(service.min_price).toLocaleString('en-IN')} - ${Number(service.max_price).toLocaleString('en-IN')}`;
  }
  return formatNPR(service.effective_price_npr ?? service.price_npr ?? service.price ?? 0);
}

// Normalize a person's name to Title Case (customers, therapists, due-holders), keeping what was clearly typed on purpose.
// all-lowercase words are capitalized ("mary-jane o'brien" -> "Mary-Jane O'Brien"); ALL-CAPS words are too ("RAM SHARMA" -> "Ram Sharma");
// short capitals inside a normal name ("Sita KC", "QC Scenario") and mixed case ("McDonald") stay as typed.
export function toTitleCase(str) {
  if (!str) return str;
  const cap = (w) => w.toLowerCase().replace(/(^|[-'])([a-zà-ɏ])/g, (m, sep, letter) => sep + letter.toUpperCase());
  const allCaps = /[a-zà-ɏ]/i.test(str) && str === str.toUpperCase(); // caps lock: fix every word of 3+ letters
  const keepCaps = allCaps ? 2 : 3; // inside a normal name, short capitals (KC, QC) are initials / acronyms
  return str
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[a-zà-ɏ'-]+/gi, (w) => {
      const letters = w.replace(/[-']/g, '');
      if (letters === letters.toLowerCase()) return cap(w);
      if (letters === letters.toUpperCase()) return letters.length > keepCaps ? cap(w) : w;
      return w; // mixed case: typed on purpose
    });
}

// Map lowercase UI statuses back to Title-Case DB values for API calls
const STATUS_TO_DB = {
  'pending': 'Pending',
  'confirmed': 'Confirmed',
  'in-progress': 'In-Progress',
  'completed': 'Completed',
  'cancelled': 'Cancelled',
  'no show': 'No Show',
  'no-show': 'No Show',
};

export function toDbStatus(uiStatus) {
  return STATUS_TO_DB[uiStatus] || uiStatus;
}

// No-Show status buttons were removed — cancelling a booking with reason "No
// Show" now sets status='Cancelled' + cancellation_reason='No Show' instead
// of the old real status='No Show'. Every site that used to test
// `status === 'No Show'` needs this predicate instead, so both old rows (real
// 'No Show' status, pre-dating that change) and new rows (reason-only) count.
// Accepts either a raw DB row (cancellation_reason) or a transformBooking()
// result (cancellationReason).
export function isNoShow(booking) {
  if (!booking) return false;
  const status = booking.status ? booking.status.toLowerCase() : '';
  const reason = booking.cancellationReason ?? booking.cancellation_reason;
  return status === 'no show' || (status === 'cancelled' && reason === 'No Show');
}

/**
 * Removes bookings from `previousDue` (getCustomerOutstandingBalance's result shape, keyed by
 * `.bookingId`) that are already present in `related` (fetchRelatedUnpaidBookings's raw-row
 * result shape, keyed by `.id`) — both key names refer to the same underlying bookings.id UUID.
 *
 * Why this exists: BookingActionModal.jsx's Payment tab independently fetches "Related
 * Services" (matched by customer name + exact date) and "Previous Due" (matched by phone,
 * across all dates). A real booking_group_id sibling that's unpaid always satisfies BOTH
 * queries' criteria, so without this dedup it gets listed — and summed into the Grand Total —
 * twice.
 *
 * @param {Array} previousDue - getCustomerOutstandingBalance()'s `data.bookings` array.
 * @param {Array} related - fetchRelatedUnpaidBookings()'s `data` array.
 * @returns {Array} previousDue entries whose bookingId doesn't appear in related, order preserved.
 */
export function excludeRelatedFromPreviousDue(previousDue, related) {
  const relatedIds = new Set((related || []).map(r => r.id));
  return (previousDue || []).filter(pd => !relatedIds.has(pd.bookingId));
}

export function transformBooking(dbBooking) {
  const therapist = dbBooking.therapist
    ? {
        id: dbBooking.therapist.id,
        name: dbBooking.therapist.name,
        gender: dbBooking.therapist.gender,
        room: dbBooking.room?.name || null,
      }
    : null;

  // Build therapists array from junction table (if available), fallback to single therapist
  let therapists = [];
  if (dbBooking.booking_therapists && dbBooking.booking_therapists.length > 0) {
    therapists = dbBooking.booking_therapists
      .filter(bt => bt.therapist)
      .map(bt => ({
        id: bt.therapist.id,
        name: bt.therapist.name,
        gender: bt.therapist.gender || null,
        roomId: bt.room_id || null,
        roomName: bt.room?.name || null,
        startTime: bt.start_time || null,
        endTime: bt.end_time || null,
      }));
  } else if (therapist) {
    therapists = [therapist];
  }

  const finalAmount = Number(dbBooking.final_amount ?? dbBooking.base_amount ?? 0);
  const paymentStatus = dbBooking.payment_status || 'unpaid';

  // amountPaid is derived from joined payment rows when present; otherwise fall
  // back to the status flag (exact partial amounts require the payments join).
  const paymentRows = Array.isArray(dbBooking.payments) ? dbBooking.payments : null;
  let amountPaid;
  if (paymentRows) {
    amountPaid = paymentRows.reduce((s, p) => s + Number(p.amount || 0), 0);
  } else {
    amountPaid = paymentStatus === 'paid' ? finalAmount : 0;
  }
  const amountDue = Math.max(finalAmount - amountPaid, 0);

  // Customer gratuity (migration-240) — NOT revenue, NOT part of amountPaid/amountDue.
  const tipRows = Array.isArray(dbBooking.booking_tips) ? dbBooking.booking_tips : [];
  const tipTotal = tipRows.reduce((s, t) => s + Number(t.amount || 0), 0);

  // Refunds against an already-collected payment (e.g. admin price correction).
  // payments rows stay immutable/historical — refunds are tracked separately and
  // only netted out for display, not folded into amountPaid (reports/reconciliation
  // still sum raw payments).
  const refundRows = Array.isArray(dbBooking.payment_refunds) ? dbBooking.payment_refunds : [];
  const refundTotal = refundRows.reduce((s, r) => s + Number(r.amount || 0), 0);

  return {
    id: dbBooking.booking_number,
    bookingId: dbBooking.id,
    customerId: dbBooking.customer_id || null,
    isWalkIn: !!dbBooking.is_walk_in, // ZNLY-327
    walkInLabel: dbBooking.walk_in_label || null,
    customerName: dbBooking.customer_name,
    customerEmail: dbBooking.customer_email || null,
    customerPhone: dbBooking.customer_phone || null,
    companionName: dbBooking.companion_name || null,
    companionPhone: dbBooking.companion_phone || null,
    service: dbBooking.service?.name || 'Unknown Service',
    duration: dbBooking.service
      ? `${dbBooking.service.duration_minutes} min`
      : '',
    serviceMinutes: dbBooking.service?.duration_minutes ?? null, // ZNLY-407: the service's own length; the booking is longer than this when it was made longer
    time: dbBooking.start_time ? dbBooking.start_time.slice(0, 5) : '',
    date: dbBooking.date,
    status: dbBooking.status ? dbBooking.status.toLowerCase() : 'pending',
    cancellationReason: dbBooking.cancellation_reason || null,
    paymentStatus,
    baseAmount: Number(dbBooking.base_amount || 0),
    discountAmount: Number(dbBooking.discount_amount || 0),
    finalAmount,
    amountPaid,
    amountDue,
    dueHolderName: dbBooking.due_holder_name || null,
    therapist,
    therapists,
    serviceId: dbBooking.service_id || null,
    roomId: dbBooking.room_id || null,
    roomName: dbBooking.room?.name || null,
    branchId: dbBooking.branch_id || null,
    branchName: dbBooking.branch?.name || null,
    startTime: dbBooking.start_time || null,
    endTime: dbBooking.end_time || null,
    // created_by is NULL only for customer self-bookings from the public flow (migration-159), so it marks "Online" rows.
    createdBy: dbBooking.created_by ?? null,
    createdAt: dbBooking.created_at || null,
    // Team-level "seen" (migration-335): NULL on an online booking = nobody has opened it yet.
    acknowledgedAt: dbBooking.acknowledged_at || null,
    acknowledgedBy: dbBooking.acknowledged_by || null,
    specialRequests: dbBooking.special_requests || null,
    genderPreference: dbBooking.gender_preference || null,
    referredBy: dbBooking.referred_by || null,
    referralSource: dbBooking.referral_source || null,
    referralSourceDetail: dbBooking.referral_source_detail || null,
    price: formatNPR(dbBooking.final_amount ?? dbBooking.base_amount ?? 0),
    isLocked: dbBooking.is_locked || false,
    discountReason: dbBooking.discount_reason || '', // ZNLY-615: checkout's "Discount · <reason>" line
    bookingGroupId: dbBooking.booking_group_id || null,
    visitId: dbBooking.visit_id || null, // ZNLY-402: the visit link (NULL = its own visit); see utils/visit.js
    payments: paymentRows
      ? paymentRows.map(p => ({ id: p.id || null, amount: Number(p.amount || 0), paymentMode: p.payment_mode, createdAt: p.created_at }))
      : [],
    tips: tipRows.map(t => ({ id: t.id || null, amount: Number(t.amount || 0), createdAt: t.created_at, receivedByName: t.receiver?.full_name || null })),
    tipTotal,
    refunds: refundRows.map(r => ({ id: r.id || null, amount: Number(r.amount || 0), reason: r.reason || null, createdAt: r.created_at })),
    refundTotal,
  };
}

export function transformBookings(dbBookings) {
  return dbBookings.map(transformBooking);
}

// Membership status is COMPUTED from balance/total_deposited/activation_date/expiry_date
// instead of stored. See migration-045-memberships.sql §"Status (pending/active/lapsed/depleted)
// is computed, not stored".
function computeMembershipStatus(m) {
  const advance = Number(m.tier?.advance_amount ?? 0);
  const total = Number(m.total_deposited ?? 0);
  const balance = Number(m.balance ?? 0);
  if (!m.activation_date) {
    if (balance <= 0 && total > 0) return 'depleted';
    return total >= advance ? 'active' : 'pending';
  }
  if (balance <= 0) return 'depleted';
  const today00 = nepalLocalDate(); // the Nepal day at local midnight
  const expiry = m.expiry_date ? new Date(m.expiry_date + 'T00:00:00') : null;
  if (expiry && expiry < today00) return 'lapsed';
  return 'active';
}

export function transformMembership(dbMembership) {
  if (!dbMembership) return null;
  const tier = dbMembership.tier || dbMembership.membership_tiers || null;
  const customer = dbMembership.customer || dbMembership.customers || null;
  const status = computeMembershipStatus({ ...dbMembership, tier });
  return {
    id: dbMembership.id,
    orgId: dbMembership.org_id,
    customerId: dbMembership.customer_id,
    customerName: customer?.full_name || null,
    customerPhone: customer?.phone || null,
    customerEmail: customer?.email || null,
    customerGender: customer?.gender || null,
    customerDateOfBirth: customer?.date_of_birth || null,
    customerBranchId: customer?.branch?.id || null,
    customerBranchName: customer?.branch?.name || null,
    membershipNumber: dbMembership.membership_number || null,
    tierId: dbMembership.tier_id,
    tierName: tier?.name || null,
    tierCodePrefix: tier?.code_prefix || null,
    tierAdvanceAmount: tier ? Number(tier.advance_amount) : null,
    tierDiscountRules: tier?.discount_rules || {},
    tierValidityDays: tier?.validity_days || null,
    totalDeposited: Number(dbMembership.total_deposited || 0),
    balance: Number(dbMembership.balance || 0),
    activationDate: dbMembership.activation_date || null,
    expiryDate: dbMembership.expiry_date || null,
    birthdayPerkUsedAt: dbMembership.birthday_perk_used_at || null,
    notes: dbMembership.notes || null,
    createdBy: dbMembership.created_by || null,
    createdAt: dbMembership.created_at || null,
    status,
  };
}

export function transformMemberships(dbRows) {
  return (dbRows || []).map(transformMembership);
}
