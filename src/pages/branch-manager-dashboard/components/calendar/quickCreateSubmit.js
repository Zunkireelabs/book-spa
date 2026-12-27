import { visitUpdate } from '../../../../services/visitApi';
import { createBooking, createBookingGroup, joinVisitOfBooking, fillCustomerDateOfBirth, updateBookingStatus, editCheckoutLine } from '../../../../services/api';
import { friendlyError } from '../../../../utils/friendlyError';
import { wordBranch } from '../../../../utils/industryTerms';
import { layoutSequential, runsPastMidnight } from '../../../../utils/comboSequence';

/** The row a refusal is about: first row the server marks block / warn, else any row with a reason that is not a plain change / keep. */
export const refusedRow = (rows) => {
  const rs = (rows || []).filter((r) => r.booking_id && r.reason);
  return rs.find((r) => r.verdict === 'block') || rs.find((r) => r.verdict === 'warn') || rs.find((r) => r.verdict !== 'change' && r.verdict !== 'keep') || null;
};

// Changed prices go through the same database rule as the booking panel and checkout (reason, role limit, history), so they are applied once the booking exists.
// The booking is already made: a refusal keeps the list price and comes back as a sentence for the toast, never as a failed booking.
const applyPrices = async (pairs) => {
  const results = await Promise.all(pairs.filter(([id, p]) => id && p).map(([id, p]) => editCheckoutLine({ bookingId: id, price: p.price, reason: p.reason })));
  const failed = results.find((r) => r.error);
  return failed ? `Booking created, but a price was not changed: ${friendlyError(failed.error, 'change it from the booking.')}` : null;
};

// A birthday picked for a NEW customer is written to their profile once the booking exists (createBooking has no birthday field).
// It only ever fills an EMPTY birthday: a phone/email that matched an existing customer keeps the saved one (fillCustomerDateOfBirth guards in SQL).
// Best effort: the booking is already made, so a failed write never turns it into an error.
export const saveBirthday = async (customerId, dateOfBirth) => {
  if (!customerId || !dateOfBirth) return;
  try { await fillCustomerDateOfBirth(customerId, dateOfBirth); } catch { /* optional detail */ }
};

// Create the booking(s) from the QuickCreatePanel form. Shared by the Calendar and the Dashboard so both host the panel identically.
// Resolves { error } (a message: the panel stays open) or { toast: { msg, type? } } (done: the caller closes the panel and refreshes).
export async function submitQuickCreate(args) {
  const madeIds = [];
  const r = await createAll({ ...args, madeIds });
  // The panel's one Confirm books AND confirms (confirmNow); with the confirmation step OFF (migration 531) every new booking is confirmed too.
  // Same call the walk-in auto-confirm in CreateBookingHost makes (state machine + server checks). A refusal is never swallowed: the booking stays
  // Waiting and the toast says why. A group that failed part-way still confirms what the panel's Confirm already booked.
  const { confirmAfterCreate, confirmNow } = args.formData;
  const ids = confirmNow || confirmAfterCreate ? madeIds.filter(Boolean) : [];
  if (!ids.length || (r.error && !confirmNow)) return r;
  const results = await Promise.all(ids.map((bookingId) => updateBookingStatus({ bookingId, newStatus: 'Confirmed' })));
  const refused = results.map((c) => c?.error).filter(Boolean);
  if (!refused.length || r.error) return r;
  const why = friendlyError(refused[0], 'it could not be confirmed.');
  const which = refused.length === ids.length ? (ids.length > 1 ? 'They are' : 'It is') : `${refused.length} of ${ids.length} are`;
  return { ...r, toast: { msg: `Booked, but not confirmed: ${why} ${which} still waiting for confirmation.`, type: 'error' } };
}

async function createAll({ formData, branchId, guard, joinVisitOfBookingId = null, madeIds }) {
  if (!branchId) return { error: `Missing ${wordBranch()} info.` };
  const date = formData.bookingDate;
  const startTime = formData.bookingTime;
  if (!date || !startTime) return { error: 'Date and time are required.' };

  // ZNLY-402 piece 5: Edit booking = ONE all-or-nothing visit_update (nothing is half-saved). A refusal names the service row it is about.
  if (formData.edit) {
    const { visitKey, changes, order } = formData.edit;
    const res = await guard(async (overrideReason) => {
      const x = await visitUpdate({ visitKey, changes, overrideReason });
      // Only 'warn' rows (a manager may book anyway with a reason) make the refusal overridable; any 'block' row is final.
      const rs = x.error?.rows || [];
      if (x.error && rs.some((r) => r.verdict === 'warn') && !rs.some((r) => r.verdict === 'block')) x.error.overridable = true;
      return x;
    });
    if (res.error) {
      // The refused service: the row the server names (booking_id + reason). Its reason is shown on THAT card (index 0 = the first service).
      const bad = refusedRow(res.error.rows);
      const idx = bad ? order.indexOf(bad.booking_id) : -1;
      // The row's reason is the server's raw sentence ("Room is fully booked for this time range."): put the code back in front so friendlyError words it like everywhere else.
      const text = friendlyError(bad?.reason && res.error.code ? { message: `${res.error.code}: ${bad.reason}` } : res.error, 'Nothing was saved. Try again.');
      return { error: text, code: res.error.code, raw: res.error, row: idx >= 0 ? idx : undefined };
    }
    return { toast: { msg: 'Booking updated' }, bookingId: order[0] };
  }

  // Group booking: one booking per person, all sharing one booking_group_id.
  // Created sequentially so each room-capacity check sees prior group members
  // (matters for a Couple sharing one room, and Separate rooms running low).
  if (formData.mode === 'group') {
    const people = formData.people || [];
    if (people.length === 0) return { error: 'Add at least one person.' };
    const groupId = crypto.randomUUID();
    let created = 0;
    const prices = [];
    for (let i = 0; i < people.length; i++) {
      const person = people[i];
      const fields = (overrideReason) => ({
        branchId,
        serviceId: person.serviceId,
        date,
        startTime: person.startTime || startTime,
        customerName: person.customerName,
        customerPhone: person.customerPhone,
        customerEmail: person.customerEmail,
        customerGender: person.customerGender,
        knownCustomerId: person.knownCustomerId || undefined, // ZNLY-303: a guest picked from customer search links to that customer
        isWalkIn: person.isWalkIn || undefined, // ZNLY-327
        walkInLabel: person.walkInLabel || undefined,
        specialRequests: formData.specialRequests,
        therapistIds: person.therapistIds,
        roomId: person.roomId || undefined,
        bookingGroupId: groupId,
        overrideReason,
      });
      const fail = async (error) => {
        await applyPrices(prices); // the guests already booked keep their changed prices
        const who = person.customerName || `person ${i + 1}`;
        const tail = created > 0 ? ` (${created} booking${created > 1 ? 's' : ''} already created)` : '';
        return { error: `Failed for ${who}: ${friendlyError(error, 'could not create booking.')}${tail}`, code: error.code, raw: error, partial: created > 0 ? { created, total: people.length } : undefined };
      };
      const result = await guard((overrideReason) => createBooking(fields(overrideReason)));
      if (result.error) return fail(result.error);
      created++; madeIds.push(result.data?.id);
      prices.push([result.data?.id, person.priceEdit]);
      await saveBirthday(result.data?.customer_id, person.dateOfBirth);
      // More services for this guest: one booking each, back to back (startTime from the panel), on the profile the first one resolved.
      const linkId = person.isWalkIn ? undefined : (result.data?.customer_id || person.knownCustomerId || undefined);
      for (const extra of person.extras || []) {
        const more = await guard((overrideReason) => createBooking({ ...fields(overrideReason), serviceId: extra.serviceId, startTime: extra.startTime, therapistIds: extra.therapistIds || null, knownCustomerId: linkId }));
        if (more.error) return fail(more.error);
        created++; madeIds.push(more.data?.id);
        prices.push([more.data?.id, extra.priceEdit]);
      }
    }
    const priceProblem = await applyPrices(prices);
    if (priceProblem) return { toast: { msg: priceProblem, type: 'error' } };
    return { toast: { msg: `${created} bookings created for ${people[0]?.customerName || 'the group'}` } };
  }

  // ZNLY-402: "+ Service" joins the source booking's visit (ON orgs; the source is stamped first when it has none). OFF org / no source: visitId stays null.
  let visitId = null;
  if (joinVisitOfBookingId) {
    const joined = await joinVisitOfBooking({ sourceBookingId: joinVisitOfBookingId, branchId, date });
    if (joined.error) return { error: friendlyError(joined.error, 'Could not add this service to the booking.'), code: joined.error.code, raw: joined.error };
    visitId = joined.data || null;
  }

  // ZNLY-402: several services for one person (org setting ON): one Save makes every row with ONE visit_id. createBookingGroup does the work and, when a
  // later row is refused, cancels the rows already made (staffRollback), so nothing is left half-made; the refused row's number comes back as `row`.
  if (formData.multiServices?.length > 1) {
    // A manager / admin can book anyway with a reason (same prompt, same record as a single booking). It is asked ONCE, before anything is created:
    // the first attempt reports the overridable problem without creating, the guard asks for the reason, and the second attempt applies it only to the rows that need it.
    const needing = formData.multiServices.findIndex((s) => s.overrideNeeded);
    const multi = await guard((overrideReason) => (needing >= 0 && !overrideReason
      ? Promise.resolve({ data: null, error: { overridable: true, code: 'OVERRIDE_NEEDED', message: `Service ${needing + 1 + (formData.serviceNumberOffset || 0)}: ${formData.multiServices[needing].overrideNote || 'outside the usual availability'}` } })
      : createBookingGroup({
      branchId,
      date,
      startTime,
      staffRollback: true,
      visitId: visitId || undefined,
      customerName: formData.customerName,
      customerPhone: formData.customerPhone,
      customerEmail: formData.customerEmail,
      customerGender: formData.customerGender,
      specialRequests: formData.specialRequests,
      roomId: formData.roomId || undefined,
      referringCustomerId: formData.referringCustomerId,
      referringRewardType: formData.referringRewardType,
      referringRewardAmount: formData.referringRewardAmount,
      knownCustomerId: formData.knownCustomerId || undefined,
      isWalkIn: formData.isWalkIn || undefined,
      walkInLabel: formData.walkInLabel || undefined,
      services: formData.multiServices.map((s) => (s.overrideNeeded ? { ...s, overrideReason } : s)),
    })));
    if (multi.error) return { error: friendlyError(multi.error, 'Failed to create booking.'), code: multi.error.code, raw: multi.error, row: multi.error.failedRow, partial: multi.error.partial };
    const first = multi.data?.bookings?.[0];
    madeIds.push(...(multi.data?.bookings || []).map((b) => b.id));
    await saveBirthday(first?.customer_id, formData.dateOfBirth);
    const priceProblem = await applyPrices(multi.data.bookings.map((b, i) => [b.id, formData.multiServices[i].priceEdit]));
    return { toast: priceProblem ? { msg: priceProblem, type: 'error' } : { msg: `Booking created: ${multi.data.bookings.length} services` }, bookingId: first?.id, bookingNumber: first?.booking_number, visitId };
  }

  // ZNLY-590: a combo's lines ride on the booking's own INSERT (migration 487): one request, so a refused line saves nothing and the form stays filled.
  if (formData.comboAssignments?.length > 0 && runsPastMidnight(formData.comboAssignments, startTime)) {
    return { error: 'This would run past midnight. Please choose an earlier start time.', code: 'BOOKING_CROSSES_MIDNIGHT' };
  }
  const comboItems = formData.comboAssignments?.length > 0
    ? layoutSequential(formData.comboAssignments, startTime, date) // ZNLY-791: back to back, unassigned
    : undefined;

  const result = await guard((overrideReason) => createBooking({
    branchId,
    comboItems,
    visitId: visitId || undefined,
    serviceId: formData.serviceId,
    date,
    startTime,
    customerName: formData.customerName,
    customerPhone: formData.customerPhone,
    customerEmail: formData.customerEmail,
    customerGender: formData.customerGender,
    specialRequests: formData.specialRequests,
    therapistIds: formData.therapistIds || (formData.therapistId ? [formData.therapistId] : null),
    // Zennly: bookings.room_id is NOT NULL, so "Any available" must let createBooking auto-assign a room ('none' would insert NULL).
    roomId: formData.roomId || undefined,
    therapistRoomOverrides: formData.therapistRoomOverrides,
    companionName: formData.companionName,
    companionPhone: formData.companionPhone,
    referringCustomerId: formData.referringCustomerId,
    referringRewardType: formData.referringRewardType,
    referringRewardAmount: formData.referringRewardAmount,
    knownCustomerId: formData.knownCustomerId || undefined,
    isWalkIn: formData.isWalkIn || undefined, // ZNLY-327: no customer profile
    walkInLabel: formData.walkInLabel || undefined,
    overrideReason,
  }));
  if (result.error) return { error: friendlyError(result.error, 'Failed to create booking.'), code: result.error.code, raw: result.error };

  madeIds.push(result.data?.id);
  await saveBirthday(result.data?.customer_id, formData.dateOfBirth);
  const priceProblem = await applyPrices([[result.data?.id, formData.priceEdit]]);

  if (result.data?._therapistAssignmentWarning) {
    return { toast: { msg: `Booking created, but: ${result.data._therapistAssignmentWarning}`, type: 'error' }, bookingId: result.data?.id, bookingNumber: result.data?.booking_number };
  }
  return { toast: priceProblem ? { msg: priceProblem, type: 'error' } : { msg: 'Booking created successfully' }, bookingId: result.data?.id, bookingNumber: result.data?.booking_number, visitId };
}
