// What the customer reads when confirming a booking fails. Pure, so it is tested (ZNLY-570): the customer never sees raw RPC text.
import { AVAILABILITY_CODES } from '../../services/availability';

// Keep in sync with the error codes createBooking() (services/api.js) can return: each already carries a customer-safe message.
// Anything else (an unrecognised code, a raw database error) gets the generic message.
const KNOWN_BOOKING_ERROR_CODES = [
  'COUPLE_SERVICE_NOT_ALLOWED_IN_GROUP',
  'ROOMS_FULL',
  'ROOM_FULL',
  'INVALID_ROOM',
  'ROOM_INACTIVE',
  'INVALID_THERAPIST',
  'THERAPIST_INACTIVE',
  'THERAPIST_ABSENT',
  'THERAPIST_CHECKED_OUT',
  'THERAPIST_NOT_ELIGIBLE',
  'BOOKING_GROUP_PARTIAL',
  'NO_SERVICES',
  'THERAPIST_CONFLICT',
  'BRANCH_ONLINE_CAPACITY',
  'BRANCH_CLOSED',
  'BOOKING_CROSSES_MIDNIGHT',
  'BOOKING_CONFIRMATION_UNAVAILABLE',
  'COMBO_STAFF_CLASH', // ZNLY-582
  'COMBO_STAFF_NOT_ELIGIBLE',
  'COMBO_ROOM_FULL', // ZNLY-583
];

export const TIME_GONE = 'Sorry, that time is no longer available. Please choose another time.';
export const COMBO_UNAVAILABLE = 'Sorry, this package is not available to book online right now. Please choose another service or contact the studio.';
export const GENERIC = 'Something went wrong while confirming your booking. Please try again.';

export function bookingErrorMessage(error) {
  // Staff-availability rule: customers never see the reason (break, leave, hidden from online...), only that the time is gone.
  if (AVAILABILITY_CODES.includes(error?.code) || error?.code === 'THERAPIST_NOT_ONLINE') return TIME_GONE;
  if (error?.code === 'COMBO_PRICE_MISSING') return COMBO_UNAVAILABLE; // ZNLY-611: staff text says "set the price"; the customer must not see that
  return KNOWN_BOOKING_ERROR_CODES.includes(error?.code) && error?.message ? error.message : GENERIC;
}
