import { describe, it, expect } from 'vitest';
import { bookingErrorMessage, TIME_GONE, GENERIC, COMBO_UNAVAILABLE } from './bookingErrorMessage';

describe('bookingErrorMessage (ZNLY-570: a refused combo line)', () => {
  it('a line refused for staff hidden from online, eligibility or availability -> "time no longer available"', () => {
    for (const code of ['THERAPIST_NOT_ONLINE', 'THERAPIST_NOT_ELIGIBLE', 'OFF_SHIFT', 'ON_LEAVE', 'OVERLAP']) {
      expect(bookingErrorMessage({ code, message: `${code}: Zz Staff doesn't usually do Foot spa.` })).toBe(TIME_GONE);
    }
  });
  it('a known code keeps its customer-safe message', () => {
    expect(bookingErrorMessage({ code: 'THERAPIST_CONFLICT', message: 'One or more selected staff are already booked during this time slot.' }))
      .toBe('One or more selected staff are already booked during this time slot.');
  });
  it('raw RPC text never reaches the customer', () => {
    expect(bookingErrorMessage({ code: 'P0001', message: 'public_create_combo_booking_items: booking 1234 already has combo items' })).toBe(GENERIC);
    expect(bookingErrorMessage({ message: 'duplicate key value violates unique constraint "idx_bookings_client_request_id"' })).toBe(GENERIC);
    expect(bookingErrorMessage({ code: 'THERAPIST_CONFLICT' })).toBe(GENERIC);
    expect(bookingErrorMessage(null)).toBe(GENERIC);
  });
  it('ZNLY-582: a combo the one professional cannot take keeps its plain message', () => {
    const clash = 'That time needs a second staff member. Choose another time.';
    expect(bookingErrorMessage({ code: 'COMBO_STAFF_CLASH', message: clash })).toBe(clash);
    const ne = "This professional doesn't do every step of this combo. Choose another professional.";
    expect(bookingErrorMessage({ code: 'COMBO_STAFF_NOT_ELIGIBLE', message: ne })).toBe(ne);
  });
  it('ZNLY-611: a combo with an unpriced step shows a customer message, not the staff one', () => {
    expect(bookingErrorMessage({ code: 'COMBO_PRICE_MISSING', message: 'A step in this combo has no price set. Set the service price first.' })).toBe(COMBO_UNAVAILABLE);
  });
});
