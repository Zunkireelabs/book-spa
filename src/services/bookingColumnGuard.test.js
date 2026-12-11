import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { friendlyError } from '../utils/friendlyError';

// ZNLY-639 (migration 497): the database state machine and api.js VALID_TRANSITIONS are one rule written twice: they cannot drift.
const api = readFileSync(new URL('./api.js', import.meta.url), 'utf8');
const sql = readFileSync(new URL('../../supabase/migration-497-booking-column-guard.sql', import.meta.url), 'utf8');

const jsMap = () => {
  const body = /const VALID_TRANSITIONS = \{([\s\S]*?)\n\};/.exec(api)[1];
  const m = {};
  for (const [, from, tos] of body.matchAll(/'([^']+)':\s*\[([^\]]*)\]/g)) m[from] = [...tos.matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
  return m;
};
const sqlMap = () => {
  const body = /FUNCTION public\.booking_status_transition_ok[\s\S]*?CASE p_from([\s\S]*?)ELSE false/.exec(sql)[1];
  const m = {};
  for (const [, from, tos] of body.matchAll(/WHEN '([^']+)'\s+THEN p_to IN \(([^)]*)\)/g)) m[from] = [...tos.matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
  return m;
};

describe('booking status machine: SQL and JS cannot drift', () => {
  it('migration 497 allows exactly the transitions of VALID_TRANSITIONS', () => {
    const js = jsMap();
    const nonTerminal = Object.fromEntries(Object.entries(js).filter(([, v]) => v.length));   // terminal states fall to ELSE false
    expect(Object.keys(js)).toHaveLength(6);
    expect(sqlMap()).toEqual(nonTerminal);
  });
});

describe('guard refusals reach the screen as plain sentences', () => {
  it.each([
    ['COLUMN_NOT_ALLOWED: The price can only change together with the service or the staff member.', 'The price can only change together with the service or the staff member.'],
    ['PAYMENT_STATUS_PROTECTED: Payment status follows the payments recorded and cannot be set by hand.', 'Payment status follows the payments recorded and cannot be set by hand.'],
    ['INVALID_STATUS_TRANSITION: Cannot change a booking from Pending to In-Progress.', 'Cannot change a booking from Pending to In-Progress.'],
    ['BOOKING_IMMUTABLE: A cancelled or no-show booking cannot be repriced.', 'A cancelled or no-show booking cannot be repriced.'],
    ['DAY_LOCK_PROTECTED: Only a manager can close a day, and a closed day cannot be reopened here.', 'Only a manager can close a day, and a closed day cannot be reopened here.'],
  ])('%s', (raw, shown) => {
    expect(friendlyError({ code: 'P0001', message: raw })).toBe(shown);
  });
});
