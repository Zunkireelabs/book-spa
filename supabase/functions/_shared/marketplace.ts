// Pure helpers shared by the three marketplace edge functions (ZNLY-332). No Deno or network imports,
// so Vitest can test them (marketplace.test.ts).

/** Constant-time string compare: the work done depends only on the longer length, never on where the strings differ. */
export function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  const len = Math.max(x.length, y.length);
  let diff = x.length ^ y.length;
  for (let i = 0; i < len; i++) {
    diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  }
  return diff === 0;
}

/** True only when the header is exactly `Bearer <secret>` and the secret is non-empty. */
export function isAuthorized(authHeader: string | null | undefined, secret: string | null | undefined): boolean {
  if (!secret) return false;
  const prefix = 'Bearer ';
  const header = authHeader ?? '';
  const token = header.startsWith(prefix) ? header.slice(prefix.length) : '';
  // Compare even when the prefix is missing so every rejected request does the same work.
  const ok = timingSafeEqual(token, secret);
  return header.startsWith(prefix) && ok;
}

export interface CreateBookingBody {
  org_slug: string;
  branch_id: string;
  service_id: string;
  date: string;
  start_time: string;
  customer: { full_name: string; email?: string | null; phone: string; gender?: string | null };
  special_requests?: string | null;
  gender_preference?: string | null;
  therapist_id?: string | null;
  therapist_ids?: string[] | null;
  room_id?: string | null;
  therapist_room_overrides?: Record<string, string> | null;
  idempotency_key: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

/** Returns the first problem as a plain message, or null when the body is usable. */
export function validateCreateBookingBody(body: unknown): string | null {
  const b = body as Partial<CreateBookingBody> | null;
  if (!b || typeof b !== 'object') return 'Body must be a JSON object';
  const required: Array<[string, unknown]> = [
    ['org_slug', b.org_slug],
    ['branch_id', b.branch_id],
    ['service_id', b.service_id],
    ['date', b.date],
    ['start_time', b.start_time],
    ['customer.full_name', b.customer?.full_name],
    ['customer.phone', b.customer?.phone],
    ['idempotency_key', b.idempotency_key],
  ];
  const missing = required.find(([, v]) => v === undefined || v === null || (typeof v === 'string' && v.trim() === ''));
  if (missing) return `Missing required field: ${missing[0]}`;
  if (!UUID_RE.test(String(b.branch_id))) return 'branch_id must be a UUID';
  if (!UUID_RE.test(String(b.service_id))) return 'service_id must be a UUID';
  if (!UUID_RE.test(String(b.idempotency_key))) return 'idempotency_key must be a UUID';
  if (!DATE_RE.test(String(b.date))) return 'date must be YYYY-MM-DD';
  if (!TIME_RE.test(String(b.start_time))) return 'start_time must be HH:MM';
  const ids = [...(b.therapist_ids ?? []), ...(b.therapist_id ? [b.therapist_id] : [])];
  if (ids.some((id) => !UUID_RE.test(String(id)))) return 'therapist ids must be UUIDs';
  if (b.room_id && !UUID_RE.test(String(b.room_id))) return 'room_id must be a UUID';
  return null;
}

/** therapist_ids wins over therapist_id; empty means "any available". */
export function collapseTherapistIds(b: Pick<CreateBookingBody, 'therapist_id' | 'therapist_ids'>): string[] | null {
  const many = b.therapist_ids?.filter(Boolean);
  if (many && many.length > 0) return many;
  return b.therapist_id ? [b.therapist_id] : null;
}

/** RPC result -> HTTP status. A structured business refusal stays 200 so the caller can switch on error_code; only
 *  ORG_NOT_ENABLED (a setup problem) is 404. */
export function statusForBookingResult(data: { success?: boolean; error_code?: string } | null | undefined): number {
  if (data?.success === false && data?.error_code === 'ORG_NOT_ENABLED') return 404;
  return 200;
}

/** Postgres error from a marketplace RPC -> HTTP status + stable error_code. BSNF1 = org not opted in. */
export function mapRpcError(error: { code?: string } | null | undefined): { status: number; error_code: string } {
  if (error?.code === 'BSNF1') return { status: 404, error_code: 'ORG_NOT_ENABLED' };
  if (error?.code === '22023') return { status: 400, error_code: 'INVALID_INPUT' };
  return { status: 500, error_code: 'UNEXPECTED_ERROR' };
}

// ZNLY-748: one visit = 1..MAX_VISIT_ROWS services for one person, back to back (public_create_visit, migration 514).
export const MAX_VISIT_ROWS = 10;
const E164_RE = /^\+[1-9]\d{7,14}$/;

export interface VisitRow { service_id: string; therapist_id?: string | null }
export interface CreateVisitBody {
  org_slug: string;
  branch_id: string;
  date: string;
  start_time: string;
  rows: VisitRow[];
  customer: { full_name: string; email?: string | null; phone: string; gender?: string | null };
  special_requests?: string | null;
  gender_preference?: string | null;
  idempotency_key: string;
}

// A visit starts on a whole minute: "16:00" or "16:00:00" (what the marketplace sends); "16:00:45" is refused, never rounded (the RPC refuses it too).
// Visit-only: TIME_RE above stays as it is for marketplace-create-booking.
const VISIT_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:00)?$/;
const isStr = (v: unknown): v is string => typeof v === 'string';
const strOrNull = (v: unknown) => v === undefined || v === null || typeof v === 'string';

/** Returns the first problem as a plain message, or null when the body is usable. Shape and types only: every business rule is the RPC's.
 *  Every field is type-checked before use, so a value of the wrong type is a message (a 400), never a throw or an object passed on. */
export function validateCreateVisitBody(body: unknown): string | null {
  const b = body as Record<string, unknown> | null;
  if (!b || typeof b !== 'object' || Array.isArray(b)) return 'Body must be a JSON object';
  const c = b.customer as Record<string, unknown> | null | undefined;
  const required: Array<[string, unknown]> = [
    ['org_slug', b.org_slug],
    ['branch_id', b.branch_id],
    ['date', b.date],
    ['start_time', b.start_time],
    ['rows', b.rows],
    ['customer.full_name', c?.full_name],
    ['customer.phone', c?.phone],
    ['idempotency_key', b.idempotency_key],
  ];
  const missing = required.find(([, v]) => v === undefined || v === null || (typeof v === 'string' && v.trim() === ''));
  if (missing) return `Missing required field: ${missing[0]}`;
  if (!isStr(b.org_slug)) return 'org_slug must be a string';
  if (!isStr(b.branch_id) || !UUID_RE.test(b.branch_id)) return 'branch_id must be a UUID';
  if (!isStr(b.idempotency_key) || !UUID_RE.test(b.idempotency_key)) return 'idempotency_key must be a UUID';
  if (!isStr(b.date) || !DATE_RE.test(b.date)) return 'date must be YYYY-MM-DD';
  if (!isStr(b.start_time) || !VISIT_TIME_RE.test(b.start_time)) return 'start_time must be HH:MM in whole minutes';
  if (!Array.isArray(b.rows) || b.rows.length < 1 || b.rows.length > MAX_VISIT_ROWS) {
    return `rows must be a list of 1 to ${MAX_VISIT_ROWS} services`;
  }
  for (let i = 0; i < b.rows.length; i++) {
    const r = b.rows[i] as Record<string, unknown> | null;
    if (!r || typeof r !== 'object' || Array.isArray(r)) return `rows[${i}] must be an object`;
    if (!isStr(r.service_id) || !UUID_RE.test(r.service_id)) return `rows[${i}].service_id must be a UUID`;
    if (r.therapist_id != null && (!isStr(r.therapist_id) || !UUID_RE.test(r.therapist_id))) return `rows[${i}].therapist_id must be a UUID or null`;
  }
  if (!c || !isStr(c.full_name)) return 'customer.full_name must be a string';
  if (!isStr(c.phone) || !E164_RE.test(c.phone)) return 'customer.phone must be E.164, e.g. +9779800000000';
  if (!strOrNull(c.email)) return 'customer.email must be a string or null';
  if (!strOrNull(c.gender)) return 'customer.gender must be a string or null';
  if (!strOrNull(b.special_requests)) return 'special_requests must be a string or null';
  if (!strOrNull(b.gender_preference)) return 'gender_preference must be a string or null';
  return null;
}

/** True for a real calendar day (2026-02-30 matches DATE_RE but is not one: Postgres would raise 22008 and the caller would see a 500). */
export function isRealDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** The RPC's p_rows: only the two known keys, in pick order; a missing therapist_id means "any" (null). */
export function toVisitRows(rows: VisitRow[]): Array<{ service_id: string; therapist_id: string | null }> {
  return rows.map((r) => ({ service_id: r.service_id, therapist_id: r.therapist_id ?? null }));
}

// ZNLY-778: the customer's cancel of a visit (marketplace_cancel_booking, migration 519).
export interface CancelBookingBody {
  org_slug: string;
  booking_number: string;
  email: string;
  idempotency_key: string;
  /** The start of every service the customer was looking at, Kathmandu wall clock, `YYYY-MM-DDTHH:MM`, any order. */
  expected_starts?: string[] | null;
}

/** Returns the first problem as a plain message, or null when the body is usable. Shape and types only: every business rule is the RPC's. */
export function validateCancelBookingBody(body: unknown): string | null {
  const b = body as Record<string, unknown> | null;
  if (!b || typeof b !== 'object' || Array.isArray(b)) return 'Body must be a JSON object';
  for (const key of ['org_slug', 'booking_number', 'email', 'idempotency_key']) {
    const v = b[key];
    if (v === undefined || v === null || (isStr(v) && v.trim() === '')) return `Missing required field: ${key}`;
    if (!isStr(v)) return `${key} must be a string`;
  }
  if (!UUID_RE.test(b.idempotency_key as string)) return 'idempotency_key must be a UUID';
  const at = b.expected_starts;
  const isStart = (v: unknown) => isStr(v) && /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(v) && isRealDate(v.slice(0, 10));
  // Array.from: every() would skip the holes of a sparse array
  if (at != null && (!Array.isArray(at) || at.length < 1 || at.length > 20 || !Array.from(at).every(isStart))) {
    return 'expected_starts must be a list of 1 to 20 real dates and times as YYYY-MM-DDTHH:MM';
  }
  return null;
}

/** Deadlock, serialization failure, or two requests racing on one idempotency_key: Postgres rolled our side back, the same request is safe to send again. */
export function isRetryableRpcError(error: { code?: string } | null | undefined): boolean {
  return error?.code === '40P01' || error?.code === '40001' || error?.code === '23505';
}
