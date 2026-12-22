// ZNLY-778: the pure parts of marketplace-cancel-booking.
import { describe, expect, it } from 'vitest';
import { isRetryableRpcError, statusForBookingResult, validateCancelBookingBody } from './marketplace';

const ok = { org_slug: 'spa', booking_number: 'BK-20261216-0001', email: 'a@b.test', idempotency_key: '77800000-0000-0000-0000-000000000001' };

describe('validateCancelBookingBody', () => {
  it('accepts the contract body', () => {
    expect(validateCancelBookingBody(ok)).toBeNull();
  });
  it.each(['org_slug', 'booking_number', 'email', 'idempotency_key'])('requires %s, as a non-blank string', (key) => {
    for (const v of [undefined, null, '', '   ']) expect(validateCancelBookingBody({ ...ok, [key]: v })).toBe(`Missing required field: ${key}`);
    for (const v of [7, {}, ['x']]) expect(validateCancelBookingBody({ ...ok, [key]: v })).toBe(`${key} must be a string`);
  });
  it('requires a UUID key', () => {
    expect(validateCancelBookingBody({ ...ok, idempotency_key: 'abc' })).toBe('idempotency_key must be a UUID');
  });
  const t = '2026-12-16T09:05';
  it.each([undefined, null, [t], [t, t], ['2028-02-29T23:59', t], Array(20).fill(t)])('accepts expected_starts %j', (v) => {
    expect(validateCancelBookingBody({ ...ok, expected_starts: v })).toBeNull();
  });
  it.each([
    [], Array(21).fill(t), t, 7, {}, [t, null], [t, 7], [''], ['2026-12-16'], ['2026-12-16 09:05'], ['2026-12-16T9:05'], ['2026-12-16T09:05:00'],
    ['2026-12-16T09:05Z'], [' 2026-12-16T09:05'], ['2026-12-16T24:00'], ['2026-12-16T09:60'], ['2026-02-30T09:05'], [t, '2026-13-01T09:05'],
  ].map((v) => [v]))('refuses expected_starts %j, naming the field', (v) => {
    expect(validateCancelBookingBody({ ...ok, expected_starts: v })).toBe('expected_starts must be a list of 1 to 20 real dates and times as YYYY-MM-DDTHH:MM');
  });
  it.each([null, 'x', 7, []])('refuses a body that is not an object: %j', (body) => {
    expect(validateCancelBookingBody(body)).toBe('Body must be a JSON object');
  });
});

describe('rpc answer -> http', () => {
  it.each(['40P01', '40001', '23505'])('%s is retryable', (code) => {
    expect(isRetryableRpcError({ code })).toBe(true);
  });
  it.each(['42501', '22023', '57014', undefined])('%s is not', (code) => {
    expect(isRetryableRpcError({ code })).toBe(false);
  });
  it('only ORG_NOT_ENABLED is a 404', () => {
    expect(statusForBookingResult({ success: false, error_code: 'ORG_NOT_ENABLED' })).toBe(404);
    for (const error_code of ['BOOKING_NOT_FOUND', 'SELF_SERVICE_OFF', 'STARTED', 'NOT_UPCOMING', 'PAID', 'LOCKED', 'TOO_LATE', 'IDEMPOTENCY_KEY_CONFLICT']) {
      expect(statusForBookingResult({ success: false, error_code })).toBe(200);
    }
  });
});
