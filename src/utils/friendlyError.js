// User-facing copy for an error coming back from the API / a Postgres RPC.
//  - network failures ("TypeError: Failed to fetch" and friends, matched by message only) become one plain sentence;
//  - any other JS TypeError is a bug, not a network problem, so it gets the fallback copy instead of leaking its message;
//  - the "function_name: " prefix the SQL functions put on their RAISE EXCEPTION messages is stripped
//    ("reschedule_booking: slot no longer available" -> "Slot no longer available").
import { localizeTerms } from './industryTerms';

const NETWORK = /failed to fetch|networkerror|network request failed|load failed|fetch failed|timeout|timed out/i;

// Deliberately does not promise "nothing was changed": a request can commit before the connection drops.
export const NETWORK_ERROR_COPY = "Couldn't reach the server. Check your connection and try again.";

// For non-idempotent writes (reschedule, rebook) whose request may have committed before the connection dropped.
export const NETWORK_CHECK_CALENDAR_COPY = 'Connection lost. The booking may have saved. Check the calendar before trying again.';

// The server's own text of an error. plainError (api.js) moves it to rawMessage and puts screen copy in message, so a parser that
// matches server wording ("<function>: …", "has already been paid") reads this, never message alone. Works on wrapped, raw and string errors.
export const serverErrorText = (err) => String((typeof err === 'string' ? err : (err?.rawMessage ?? err?.message)) || '');

export const isNetworkError = (err) =>NETWORK.test((typeof err === 'string' ? err : err?.message) || '');

// Generic copy for anything that reads like database/engine text (snake_case identifiers, constraint / schema /
// permission wording, PostgREST codes). The technical detail goes to the console only, never on screen.
export const GENERIC_SAVE_ERROR_COPY = "Couldn't save. Please try again, or contact support if it keeps happening.";

const TECHNICAL = new RegExp([
  '\\b[a-z]+(?:_[a-z0-9]+)+\\b',                 // snake_case identifier (column, key, function, table)
  'violates|constraint|schema cache|relation "|column "|function public',
  'permission denied|row-level security|\\brls\\b|jwt|pgrst|sqlstate|syntax error|invalid input syntax',
  'null value in|duplicate key|unique key|foreign key|could not find the|unknown (?:setting )?key|not-null',
  'cannot read prop|undefined is not|is not a function|unexpected token',
].join('|'), 'i');

const VIEW_ONLY_COPY = "View-only account: you can't change this.";

// Known booking / customer failures that reach the screen as raw Postgres text, mapped to the sentence staff need.
const KNOWN = [
  // ZNLY-697: a view-only admin's write, refused by the database (migration 505).
  [/VIEW_ONLY/, () => VIEW_ONLY_COPY],
  // ZNLY-703: the RPCs' own role checks. A refusal that allows staff can only be a view-only account; a manager / admin one may be a staff login.
  [/staff, manager, or admin role required|manager, admin, or staff role required/i, () => VIEW_ONLY_COPY],
  [/role required|requires manager or admin role|(?:^|: )(?:manager or admin|managers and admins|admins?) only\b/i, () => "Your account isn't allowed to do this."],
  // ZNLY-706 (migration 508): reschedule_booking refusals. The server sentence is already plain; show it without the code prefix.
  [/ALREADY_ON_BOOKING|SLICE_PAST_MIDNIGHT/, (raw) => String(raw).replace(/^[\s\S]*?(?:ALREADY_ON_BOOKING|SLICE_PAST_MIDNIGHT):\s*/, '')],
  // ZNLY-545: Postgres cancelled a slow query (57014). The server was reached, so not the network copy; the statement rolled back.
  [/statement timeout/i, () => 'The server took too long to answer. Please try again.'],
  [/P0275|FUTURE_BOOKING/, (raw) => String(raw).replace(/^[\s\S]*?(This booking is for [^.]+\. Move it to today to [^.]+\.)[\s\S]*$/, '$1')],
  [/excl_therapist_overlap|conflicting key value violates exclusion constraint/i,
    () => localizeTerms('This therapist already has a booking at that time. Pick another time or person.')],
  // ZNLY-266: a staff Confirm / Start / Complete refused because the room is full (the DB guard's CODE: text).
  [/ROOM_AT_CAPACITY/, () => 'That room is fully booked at this time. Choose another time or room.'],
  // ZNLY-615: a payment above the price (the price was edited on another device, or the screen is old). Raised by the payment trigger and the payment RPCs.
  [/OVERPAYMENT_PRICE_CHANGED|exceeds remaining balance/i, () => 'The price changed. Reopen checkout to see the new amount.'],
  // ZNLY-691 (migration 512): the payment named a price that is no longer the booking's price. Nothing was written.
  [/(?<!OVERPAYMENT_)PRICE_CHANGED/, () => 'The price changed while you were paying. Check the new total and pay again.'],
  [/COMBO_LINE_BAD_CHANGES/, () => "That change isn't valid. Reload the booking and try again."], // ZNLY-791: assign_combo_line got a malformed time / person / room
  // ZNLY-791: assign_combo_line refused a person / room that is not this business's, or is switched off.
  [/INVALID_STAFF/, () => "That person isn't on your team. Pick someone else."],
  [/THERAPIST_INACTIVE/, () => 'That team member is switched off. Pick someone else.'],
  [/INVALID_ROOM/, () => "That room isn't available at this branch. Pick another room."],
  [/ROOM_INACTIVE/, () => 'That room is switched off. Pick another room.'],
  [/COMBO_PRICE_MISSING/, () => 'A step in this combo has no price set. Set the service price first.'], // ZNLY-590
  [/COMBO_ROOM_FULL/, () => 'Steps of this combo run at the same time and the room has too few places. Choose another time or room.'], // ZNLY-583
  // set_user_pin (migration-416): a refused PIN save, in plain words.
  [/set_user_pin: (?:not allowed|no such user)/i, () => "You can't set this person's PIN. Ask an admin."],
  [/PIN must be exactly 4 digits/i, () => 'PIN must be 4 digits.'],
  // Admin corrections / delete (migrations 232-336): the one place their refusals get plain words.
  [/BOOKING_HAS_FINANCIAL_RECORDS/, () => "This booking has money or other records on it, so it can't be deleted. Cancel it instead; it stays in history."],
  [/CORRECTION_BELOW_PAID/, (raw) => {
    const m = String(raw).match(/total to ([\d.]+) while ([\d.]+) has/);
    if (!m) return "The total can't go below what was already paid. To give the money back, cancel the booking and refund it.";
    const n = (x) => `NPR ${Number(x).toLocaleString('en-IN')}`;
    return `The total can't go below what was already paid (${n(m[2])}; new total ${n(m[1])}). To give the money back, cancel the booking and refund it.`;
  }],
  [/admin_correct_payment_(?:mode|amount): that day has already been closed/, () => "That day is already closed, so this payment can't be changed."],
  [/admin_correct_payment_mode: new (?:payment )?mode is the same/, () => "That is the payment method it already has."],
  [/admin_correct_payment_amount: new amount is the same/, () => "That is the amount it already has."],
  [/customers_org_nphone_uniq|duplicate key[\s\S]*phone|phone[\s\S]*duplicate key/i,
    () => 'A customer with this phone number already exists.'],
];

export const looksTechnical = (msg) => TECHNICAL.test(msg || '');

export const friendlyError = (err, fallback = GENERIC_SAVE_ERROR_COPY) => {
  const raw = (typeof err === 'string' ? err : err?.message) || '';
  if (!raw.trim()) return fallback;
  // 23P01 = exclusion_violation: the therapist-overlap guard (migration-414), whatever text it carries.
  if (err?.code === '23P01') return localizeTerms('This therapist already has a booking at that time. Pick another time or person.');
  for (const [re, say] of KNOWN) if (re.test(raw)) return say(raw);
  if (NETWORK.test(raw)) return NETWORK_ERROR_COPY;
  if (err?.name === 'TypeError') return fallback;
  const msg = raw.replace(/^\s*(?:[a-z][a-z0-9_]*|[A-Z][A-Z0-9_]{2,}):\s+/, '').trim();   // 'fn_name: ' and 'ERROR_CODE: ' (LOCATION_INACTIVE, DAY_LOCKED) prefixes
  if (!msg) return fallback;
  // CODE_PREFIXED errors (DAY_LOCKED, ROOM_AT_CAPACITY, THERAPIST_ABSENT...) are written for staff on purpose: never hidden.
  const authored = /^\s*[A-Z][A-Z0-9_]{2,}:\s/.test(raw);
  if (!authored && looksTechnical(msg)) {
    // eslint-disable-next-line no-console
    console.error('[friendlyError] raw error hidden from the screen:', raw);
    return fallback;
  }
  return localizeTerms(msg.charAt(0).toUpperCase() + msg.slice(1));
};
