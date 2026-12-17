// ZNLY-793: the pure parts of marketplace-reschedule.
import { describe, expect, it } from 'vitest';
import { isNotFoundRpcError, isRetryableRpcError, rescheduleRpc, statusForBookingResult, validateRescheduleBody, type RescheduleBody } from './marketplace';

const who = { org_slug: 'spa', booking_number: 'BK-20261216-0001', email: 'a@b.test' };
const U = '79300000-0000-0000-0000-000000000001';
const busy = { ...who, action: 'busy_times', branch_id: U, start_date: '2026-12-20', end_date: '2026-12-21' };
const branchBusy = { ...who, action: 'branch_busy', branch_id: U, start_date: '2026-12-20', end_date: '2026-12-21', service_id: U, duration_minutes: 60 };
const open = { ...who, action: 'open_times', branch_id: U, date: '2026-12-20', rows: [{ service_id: U }, { service_id: U, therapist_id: U }], step_min: 30 };
const move = { ...who, action: 'move', idempotency_key: U, new_date: '2026-12-20', new_start: '10:30', professional_id: U, expected_price: 900, expected_starts: ['2026-12-18T10:00'] };

describe('validateRescheduleBody: the four contract bodies', () => {
  it.each([busy, branchBusy, open, move, { ...move, professional_id: null, expected_starts: null }, { ...move, new_start: '10:30:00', expected_price: 0 }])('accepts %j', (b) => {
    expect(validateRescheduleBody(b)).toBeNull();
  });
  it.each([null, 'x', 7, []])('refuses a body that is not an object: %j', (b) => expect(validateRescheduleBody(b)).toBe('Body must be a JSON object'));
  it.each([undefined, null, '', 'cancel', 7])('refuses action %j', (action) => {
    expect(validateRescheduleBody({ ...busy, action })).toBe('action must be one of busy_times, branch_busy, open_times, move');
  });
  it.each(['org_slug', 'booking_number', 'email'])('requires %s, as a non-blank string', (key) => {
    for (const v of [undefined, null, '', '  ']) expect(validateRescheduleBody({ ...move, [key]: v })).toBe(`Missing required field: ${key}`);
    for (const v of [7, {}, ['x']]) expect(validateRescheduleBody({ ...move, [key]: v })).toBe(`${key} must be a string`);
  });
});

describe('validateRescheduleBody: readers', () => {
  it('needs a branch and real dates, end not before start', () => {
    expect(validateRescheduleBody({ ...busy, branch_id: 'x' })).toBe('branch_id must be a UUID');
    expect(validateRescheduleBody({ ...busy, start_date: '2026-02-30' })).toBe('start_date must be a real date as YYYY-MM-DD');
    expect(validateRescheduleBody({ ...busy, end_date: '20-12-2026' })).toBe('end_date must be a real date as YYYY-MM-DD');
    expect(validateRescheduleBody({ ...busy, end_date: '2026-12-19' })).toBe('end_date must not be before start_date');
  });
  it('branch_busy: optional service and a whole duration', () => {
    expect(validateRescheduleBody({ ...branchBusy, service_id: null, duration_minutes: null })).toBeNull();
    expect(validateRescheduleBody({ ...branchBusy, service_id: 'x' })).toBe('service_id must be a UUID');
    for (const d of [0, 1.5, '60', 1441]) expect(validateRescheduleBody({ ...branchBusy, duration_minutes: d })).toBe('duration_minutes must be a whole number from 1 to 1440');
  });
  it('open_times: 1 to 10 rows, each with a service, a step of 15 or 30', () => {
    for (const rows of [undefined, [], 'x', Array(11).fill({ service_id: U })]) expect(validateRescheduleBody({ ...open, rows })).toBe('rows must be a list of 1 to 10 services');
    for (const rows of [[{}], [null], [{ service_id: 'x' }]]) expect(validateRescheduleBody({ ...open, rows })).toBe('every row needs a service_id that is a UUID');
    expect(validateRescheduleBody({ ...open, rows: [{ service_id: U, therapist_id: 'x' }] })).toBe('therapist_id must be a UUID');
    for (const s of [10, '30', 0]) expect(validateRescheduleBody({ ...open, step_min: s })).toBe('step_min must be 15 or 30');
    expect(validateRescheduleBody({ ...open, step_min: null })).toBeNull();
    expect(validateRescheduleBody({ ...open, date: '2026-13-01' })).toBe('date must be a real date as YYYY-MM-DD');
  });
});

describe('validateRescheduleBody: move', () => {
  it('needs a UUID key, a real date, a time, a UUID person or none, a price', () => {
    expect(validateRescheduleBody({ ...move, idempotency_key: 'abc' })).toBe('idempotency_key must be a UUID');
    expect(validateRescheduleBody({ ...move, new_date: '2026-02-30' })).toBe('new_date must be a real date as YYYY-MM-DD');
    for (const t of [undefined, '10', '24:00', '10:60', '10:30:61', 1030]) expect(validateRescheduleBody({ ...move, new_start: t })).toBe('new_start must be a time as HH:MM');
    expect(validateRescheduleBody({ ...move, professional_id: 'x' })).toBe('professional_id must be a UUID');
    for (const p of [undefined, null, '900', -1, Infinity, NaN, 1e9]) expect(validateRescheduleBody({ ...move, expected_price: p })).toBe('expected_price must be a number from 0 up');
  });
  const t = '2026-12-16T09:05';
  it.each([[], Array(21).fill(t), t, 7, ['2026-12-16'], ['2026-12-16T09:05:00'], ['2026-12-16T24:00'], ['2026-02-30T09:05'], [t, null]].map((v) => [v]))('refuses expected_starts %j', (v) => {
    expect(validateRescheduleBody({ ...move, expected_starts: v })).toBe('expected_starts must be a list of 1 to 20 real dates and times as YYYY-MM-DDTHH:MM');
  });
});

describe('rescheduleRpc: what each action calls', () => {
  it('busy_times', () => {
    expect(rescheduleRpc(busy as RescheduleBody)).toEqual({ fn: 'marketplace_reschedule_busy_times',
      args: { p_org_slug: 'spa', p_booking_number: who.booking_number, p_email: who.email, p_branch_id: U, p_start_date: '2026-12-20', p_end_date: '2026-12-21' } });
  });
  it('branch_busy sends the optional arguments only when given', () => {
    const a = rescheduleRpc(branchBusy as RescheduleBody).args;
    expect(a).toMatchObject({ p_service_id: U, p_duration_minutes: 60 });
    const b = rescheduleRpc({ ...branchBusy, service_id: null, duration_minutes: undefined } as RescheduleBody).args;
    expect('p_service_id' in b).toBe(false);
    expect('p_duration_minutes' in b).toBe(false);
  });
  it('open_times passes the rows with an explicit person or null, and the step only when given', () => {
    const r = rescheduleRpc(open as RescheduleBody);
    expect(r.fn).toBe('marketplace_reschedule_open_times');
    expect(r.args.p_rows).toEqual([{ service_id: U, therapist_id: null }, { service_id: U, therapist_id: U }]);
    expect(r.args.p_step_min).toBe(30);
    expect('p_step_min' in rescheduleRpc({ ...open, step_min: undefined } as RescheduleBody).args).toBe(false);
  });
  it('move: never sends p_now, no person = null (Any / keep), no starts = null', () => {
    const r = rescheduleRpc({ ...move, professional_id: undefined, expected_starts: undefined } as RescheduleBody);
    expect(r.fn).toBe('marketplace_reschedule_booking');
    expect(r.args).toEqual({ p_org_slug: 'spa', p_booking_number: who.booking_number, p_email: who.email, p_idempotency_key: U, p_new_date: '2026-12-20',
      p_new_start: '10:30', p_professional: null, p_expected_price: 900, p_expected_starts: null });
    expect('p_now' in r.args).toBe(false);
    expect(rescheduleRpc(move as RescheduleBody).args).toMatchObject({ p_professional: U, p_expected_starts: ['2026-12-18T10:00'] });
  });
});

describe('database answer -> http', () => {
  it.each(['40P01', '40001', '23505'])('%s is retryable (503 RETRY)', (code) => expect(isRetryableRpcError({ code })).toBe(true));
  it('PT404 is the readers\' "not found", and nothing else is', () => {
    expect(isNotFoundRpcError({ code: 'PT404' })).toBe(true);
    for (const code of ['42501', '40001', 'PGRST202', undefined]) expect(isNotFoundRpcError({ code })).toBe(false);
  });
  it('only ORG_NOT_ENABLED is a 404; every other refusal and a success are 200', () => {
    expect(statusForBookingResult({ success: false, error_code: 'ORG_NOT_ENABLED' })).toBe(404);
    for (const error_code of ['BOOKING_NOT_FOUND', 'RESCHEDULE_OFF', 'TOO_LATE', 'NOT_UPCOMING', 'STARTED', 'LOCKED', 'PAID', 'MOVE_LIMIT', 'DATE_TIME_ONLY', 'TIME_GONE',
      'TOO_FAR_AHEAD', 'PRICE_CHANGED', 'BOOKING_CHANGED', 'IDEMPOTENCY_KEY_CONFLICT', 'BAD_INPUT']) {
      expect(statusForBookingResult({ success: false, error_code })).toBe(200);
    }
    expect(statusForBookingResult({ success: true })).toBe(200);
  });
});
