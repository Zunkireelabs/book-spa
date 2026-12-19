import { describe, it, expect } from 'vitest';
import { friendlyError, GENERIC_SAVE_ERROR_COPY, isNetworkError, NETWORK_ERROR_COPY, NETWORK_CHECK_CALENDAR_COPY } from './friendlyError';

describe('friendlyError: server discount limit (ZNLY-622)', () => {
  it('shows the trigger refusal as a plain sentence, no code or SQL', () => {
    expect(friendlyError({ code: 'P0001', message: 'DISCOUNT_LIMIT_EXCEEDED: Discount cannot exceed 50%.' })).toBe('Discount cannot exceed 50%.');
  });
});

describe('friendlyError: booking refusals (ZNLY-266)', () => {
  it('ROOM_AT_CAPACITY → plain sentence', () => {
    expect(friendlyError({ message: 'ROOM_AT_CAPACITY: Room is fully booked for this time range.' })).toBe('That room is fully booked at this time. Choose another time or room.');
  });
  it('23P01 (therapist overlap guard) → plain conflict sentence, whatever the raw text', () => {
    const e = { code: '23P01', message: 'conflicting key value violates exclusion constraint "excl_therapist_overlap"' };
    expect(friendlyError(e)).toMatch(/already has a booking at that time/);
    expect(friendlyError(e)).not.toMatch(/excl_|constraint/);
  });
});

describe('friendlyError: PIN save refusals (set_user_pin, migration-416)', () => {
  it('maps not-allowed and bad-shape to plain sentences, no function name on screen', () => {
    expect(friendlyError({ message: "set_user_pin: not allowed" })).toBe("You can't set this person's PIN. Ask an admin.");
    expect(friendlyError({ message: 'set_user_pin: no such user' })).toBe("You can't set this person's PIN. Ask an admin.");
    expect(friendlyError({ message: 'PIN must be exactly 4 digits' })).toBe('PIN must be 4 digits.');
    expect(friendlyError({ message: 'A PIN can only be set with set_user_pin()' })).not.toMatch(/set_user_pin/);
  });
});

describe('friendlyError', () => {
  it('strips the SQL function prefix and capitalises', () => {
    expect(friendlyError({ message: 'reschedule_booking: slot no longer available' })).toBe('Slot no longer available');
    expect(friendlyError({ message: 'issue_voucher: voucher code NT 4326-1 is already in use' })).toBe('Voucher code NT 4326-1 is already in use');
  });

  it('maps network failures to one sentence', () => {
    expect(friendlyError(new TypeError('Failed to fetch'))).toBe(NETWORK_ERROR_COPY);
    expect(friendlyError({ message: 'NetworkError when attempting to fetch resource.' })).toBe(NETWORK_ERROR_COPY);
    expect(friendlyError({ message: 'Load failed' })).toBe(NETWORK_ERROR_COPY);
  });

  it('does not promise that nothing was changed', () => {
    expect(NETWORK_ERROR_COPY).toBe("Couldn't reach the server. Check your connection and try again.");
    expect(NETWORK_ERROR_COPY).not.toMatch(/nothing was changed/i);
  });

  it('has one single-sentence copy for non-idempotent writes', () => {
    expect(NETWORK_CHECK_CALENDAR_COPY).toBe('Connection lost. The booking may have saved. Check the calendar before trying again.');
  });

  it('does not treat other TypeErrors as network problems', () => {
    expect(friendlyError(new TypeError("Cannot read properties of undefined (reading 'x')"))).toBe(GENERIC_SAVE_ERROR_COPY);
    expect(friendlyError(new TypeError('x is not a function'), 'Custom fallback')).toBe('Custom fallback');
  });

  it('isNetworkError matches by message only', () => {
    expect(isNetworkError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isNetworkError({ message: 'reschedule_booking: slot no longer available' })).toBe(false);
    expect(isNetworkError(new TypeError('x is not a function'))).toBe(false);
    expect(isNetworkError(null)).toBe(false);
  });

  it('leaves ordinary messages alone', () => {
    expect(friendlyError({ message: 'Only an admin may do that.' })).toBe('Only an admin may do that.');
    expect(friendlyError('Enter a valid amount: 3')).toBe('Enter a valid amount: 3');
  });

  it('falls back when there is no message', () => {
    expect(friendlyError(null)).toBe(GENERIC_SAVE_ERROR_COPY);
    expect(friendlyError({}, 'Custom fallback')).toBe('Custom fallback');
    expect(friendlyError({ message: '  ' })).toBe(GENERIC_SAVE_ERROR_COPY);
  });

  it('hides raw database text behind the generic sentence (ZNLY-268)', () => {
    const raw = [
      'update_org_profile_settings: unknown setting key calendar_show_full_day',
      'duplicate key value violates unique constraint "bookings_pkey"',
      "Could not find the table 'public.staff_transfers' in the schema cache",
      'new row violates row-level security policy for table "customers"',
      'null value in column "branch_id" of relation "rooms" violates not-null constraint',
      'permission denied for table payments',
    ];
    for (const m of raw) expect(friendlyError({ message: m })).toBe(GENERIC_SAVE_ERROR_COPY);
    expect(friendlyError({ message: raw[0] }, 'Could not load that.')).toBe('Could not load that.');
  });

  it('keeps messages that are already friendly', () => {
    expect(friendlyError({ message: 'That room is already booked at this time.' })).toBe('That room is already booked at this time.');
    expect(friendlyError({ message: 'issue_voucher: voucher code NT 4326-1 is already in use' })).toBe('Voucher code NT 4326-1 is already in use');
    expect(friendlyError({ message: 'Discount above your limit. Ask a manager.' })).toBe('Discount above your limit. Ask a manager.');
  });

  it('keeps already-friendly "already exists" messages (ZNLY-268 review)', () => {
    for (const m of ['A category with this name already exists.', 'A service with this name already exists in your organization.',
      'transfer_therapist: a scheduled transfer already exists for this staffer; cancel it first']) {
      expect(friendlyError({ message: m })).not.toBe(GENERIC_SAVE_ERROR_COPY);
    }
    expect(friendlyError({ message: 'A tier with this name already exists.' })).toBe('A tier with this name already exists.');
    expect(friendlyError({ message: 'transfer_therapist: a scheduled transfer already exists for this staffer; cancel it first' }))
      .toBe('A scheduled transfer already exists for this staffer; cancel it first');
  });

  it('maps known booking and customer failures to specific sentences', () => {
    const overlap = 'conflicting key value violates exclusion constraint "excl_therapist_overlap"';
    expect(friendlyError({ message: overlap })).toBe('This therapist already has a booking at that time. Pick another time or person.');
    expect(friendlyError({ message: 'excl_therapist_overlap' })).toMatch(/already has a booking at that time/);
    const dup = 'duplicate key value violates unique constraint "customers_org_nphone_uniq"';
    expect(friendlyError({ message: dup })).toBe('A customer with this phone number already exists.');
  });

  it('shows code-prefixed staff messages after the prefix strip', () => {
    const cases = {
      'DAY_LOCKED: This day has been closed. No further modifications allowed.': 'This day has been closed. No further modifications allowed.',
      'BOOKING_IMMUTABLE: Completed bookings cannot be modified.': 'Completed bookings cannot be modified.',
      'OVERPAYMENT: Payment exceeds the remaining balance.': 'Payment exceeds the remaining balance.',
      'BOOKING_PAID: This booking is already paid — cancel and refund it explicitly, or collect the difference, before rescheduling.': 'This booking is already paid — cancel and refund it explicitly, or collect the difference, before rescheduling.',
      'INVALID_STAFF: one of these people is not a member of your team.': "That person isn't on your team. Pick someone else.",
      'THERAPIST_INACTIVE: Cannot assign inactive therapist: Asha': 'That team member is switched off. Pick someone else.',
      'INVALID_ROOM: Selected room is not available in this branch.': "That room isn't available at this branch. Pick another room.",
      'ROOM_INACTIVE: Spa Room 3 is not active.': 'That room is switched off. Pick another room.',
      'THERAPIST_ABSENT: Asha is marked as on_leave on this date.': 'Asha is marked as on_leave on this date.',
      'THERAPIST_CHECKED_OUT: Asha already checked out for this date.': 'Asha already checked out for this date.',
      'PUNCH_OVERLAP: This time overlaps another punch for this person.': 'This time overlaps another punch for this person.',
    };
    for (const [raw, want] of Object.entries(cases)) expect(friendlyError({ message: raw })).toBe(want);
  });

  it('still hides the raw unknown-setting-key error', () => {
    expect(friendlyError({ message: 'update_org_profile_settings: unknown setting key calendar_show_full_day' })).toBe(GENERIC_SAVE_ERROR_COPY);
  });
});

describe('admin correction / delete refusals (ZNLY-403)', () => {
  it('delete blocked: one plain sentence, no SQL words', () => {
    const m = friendlyError({ message: 'BOOKING_HAS_FINANCIAL_RECORDS: this booking cannot be deleted because it has 1 payment(s). Cancel it with a correction reason instead' });
    expect(m).toMatch(/can't be deleted/);
    expect(m).not.toMatch(/correction reason/);
  });
  it('correction below paid: no "Record a refund first", points to cancel and refund', () => {
    const m = friendlyError({ message: 'CORRECTION_BELOW_PAID: this correction would set the total to 1000.00 while 1500.00 has already been paid. Record a refund first, then correct the amount.' });
    expect(m).toContain('NPR 1,500');
    expect(m).toMatch(/cancel the booking and refund/);
    expect(m).not.toMatch(/Record a refund first/);
  });
  it('closed day and same-amount refusals', () => {
    expect(friendlyError({ message: 'admin_correct_payment_amount: that day has already been closed for this branch' })).toMatch(/already closed/);
    expect(friendlyError({ message: 'admin_correct_payment_amount: new amount is the same as the current amount' })).toMatch(/already has/);
  });
});

describe('friendlyError: statement timeout (ZNLY-545)', () => {
  it('a server-side timeout is a plain sentence, not the "check your connection" copy', () => {
    const err = { code: '57014', message: 'canceling statement due to statement timeout' };
    expect(friendlyError(err, "Couldn't load bookings.")).toBe('The server took too long to answer. Please try again.');
    expect(isNetworkError(err)).toBe(true); // retry / "check the calendar" paths still treat it as a lost answer
  });
});

describe('friendlyError: payment above the price (ZNLY-615)', () => {
  it('the trigger / payment RPC refusals say the price changed, with no amounts or function names', () => {
    const copy = 'The price changed. Reopen checkout to see the new amount.';
    expect(friendlyError({ message: 'OVERPAYMENT_PRICE_CHANGED: The price changed. Reopen checkout to see the new amount.' })).toBe(copy);
    expect(friendlyError({ message: 'record_group_payment: booking 1 — payment (NPR 1500) exceeds remaining balance (NPR 1000)' })).toBe(copy);
  });
});

describe('friendlyError: role refusals (ZNLY-703)', () => {
  it('a view-only refusal is one plain line, from either source', () => {
    const line = "View-only account: you can't change this.";
    expect(friendlyError({ message: 'staff_update_customer_contact: staff, manager, or admin role required' })).toBe(line);
    expect(friendlyError({ message: 'VIEW_ONLY: View-only account: you cannot make changes' })).toBe(line);
  });
  it('a manager-only refusal never tells a staff login it is view-only', () => {
    for (const message of ['some_fn: manager or admin role required', 'fetch_duplicate_candidates: requires manager or admin role', 'some_fn: admin only', 'manager or admin only']) {
      expect(friendlyError({ message })).toBe("Your account isn't allowed to do this.");
    }
    expect(friendlyError({ message: 'only admin can backdate activation' })).toBe('Only admin can backdate activation');
  });
});

describe('friendlyError: reschedule keeps every person (ZNLY-706)', () => {
  it('ALREADY_ON_BOOKING → the plain sentence, no code', () => {
    expect(friendlyError({ code: 'P0707', message: 'ALREADY_ON_BOOKING: Maya is already on this booking. Pick another person, or swap them first.' }))
      .toBe('Maya is already on this booking. Pick another person, or swap them first.');
  });
  it('SLICE_PAST_MIDNIGHT → the plain sentence, no code', () => {
    expect(friendlyError({ code: 'P0706', message: 'SLICE_PAST_MIDNIGHT: Maya would start before midnight or run past it at that time. Choose an earlier or later start time.' }))
      .toBe('Maya would start before midnight or run past it at that time. Choose an earlier or later start time.');
  });
});

describe('friendlyError: payment against a stale price (ZNLY-691)', () => {
  it('PRICE_CHANGED says the price changed in plain words; the older over-payment text keeps its own copy', () => {
    const copy = 'The price changed while you were paying. Check the new total and pay again.';
    expect(friendlyError({ message: 'PRICE_CHANGED: The price changed while you were paying. Check the new total and pay again.' })).toBe(copy);
    expect(friendlyError({ message: 'record_group_payment: PRICE_CHANGED' })).toBe(copy);
    expect(friendlyError({ message: 'OVERPAYMENT_PRICE_CHANGED: x' })).toBe('The price changed. Reopen checkout to see the new amount.');
  });
});
