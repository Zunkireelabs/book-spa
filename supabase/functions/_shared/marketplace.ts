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

// ZNLY-793: the customer's reschedule (marketplace-reschedule). One function, four actions: the three free-time readers of migration 521 and the move of 525.
export type RescheduleAction = 'busy_times' | 'branch_busy' | 'open_times' | 'move';
export const RESCHEDULE_ACTIONS: readonly RescheduleAction[] = ['busy_times', 'branch_busy', 'open_times', 'move'];
export interface RescheduleBody {
  action: RescheduleAction;
  org_slug: string;
  booking_number: string;
  email: string;
  branch_id?: string;
  start_date?: string;
  end_date?: string;
  service_id?: string | null;
  duration_minutes?: number | null;
  date?: string;
  rows?: Array<{ service_id: string; therapist_id?: string | null }>;
  step_min?: number | null;
  idempotency_key?: string;
  new_date?: string;
  new_start?: string;
  professional_id?: string | null;
  expected_price?: number;
  expected_starts?: string[] | null;
}

/** Returns the first problem as a plain message, or null when the body is usable. Shape and types only: every business rule is the RPC's. */
export function validateRescheduleBody(body: unknown): string | null {
  const b = body as Record<string, unknown> | null;
  if (!b || typeof b !== 'object' || Array.isArray(b)) return 'Body must be a JSON object';
  if (!isStr(b.action) || !(RESCHEDULE_ACTIONS as readonly string[]).includes(b.action)) return 'action must be one of busy_times, branch_busy, open_times, move';
  for (const key of ['org_slug', 'booking_number', 'email']) {
    const v = b[key];
    if (v === undefined || v === null || (isStr(v) && v.trim() === '')) return `Missing required field: ${key}`;
    if (!isStr(v)) return `${key} must be a string`;
  }
  const needUuid = (key: string) => (isStr(b[key]) && UUID_RE.test(b[key] as string) ? null : `${key} must be a UUID`);
  const needDate = (key: string) => (isStr(b[key]) && /^\d{4}-\d{2}-\d{2}$/.test(b[key] as string) && isRealDate(b[key] as string) ? null : `${key} must be a real date as YYYY-MM-DD`);
  switch (b.action) {
    case 'busy_times':
    case 'branch_busy': {
      const p = needUuid('branch_id') ?? needDate('start_date') ?? needDate('end_date');
      if (p) return p;
      if ((b.end_date as string) < (b.start_date as string)) return 'end_date must not be before start_date';
      if (b.action === 'branch_busy') {
        if (b.service_id != null && needUuid('service_id')) return 'service_id must be a UUID';
        const d = b.duration_minutes;
        if (d != null && !(typeof d === 'number' && Number.isInteger(d) && d >= 1 && d <= 1440)) return 'duration_minutes must be a whole number from 1 to 1440';
      }
      return null;
    }
    case 'open_times': {
      const p = needUuid('branch_id') ?? needDate('date');
      if (p) return p;
      const r = b.rows;
      if (!Array.isArray(r) || r.length < 1 || r.length > MAX_VISIT_ROWS) return `rows must be a list of 1 to ${MAX_VISIT_ROWS} services`;
      for (const row of Array.from(r) as Array<Record<string, unknown> | null>) {
        if (!row || typeof row !== 'object' || !isStr(row.service_id) || !UUID_RE.test(row.service_id)) return 'every row needs a service_id that is a UUID';
        if (row.therapist_id != null && !(isStr(row.therapist_id) && UUID_RE.test(row.therapist_id))) return 'therapist_id must be a UUID';
      }
      if (b.step_min != null && b.step_min !== 15 && b.step_min !== 30) return 'step_min must be 15 or 30';
      return null;
    }
    default: {   // move
      const p = needUuid('idempotency_key') ?? needDate('new_date');
      if (p) return p;
      if (!(isStr(b.new_start) && /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(b.new_start))) return 'new_start must be a time as HH:MM';
      if (b.professional_id != null && needUuid('professional_id')) return 'professional_id must be a UUID';
      const price = b.expected_price;
      if (!(typeof price === 'number' && Number.isFinite(price) && price >= 0 && price <= 100000000)) return 'expected_price must be a number from 0 up';
      const at = b.expected_starts;
      const isStart = (v: unknown) => isStr(v) && /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(v) && isRealDate(v.slice(0, 10));
      if (at != null && (!Array.isArray(at) || at.length < 1 || at.length > 20 || !Array.from(at).every(isStart))) {
        return 'expected_starts must be a list of 1 to 20 real dates and times as YYYY-MM-DDTHH:MM';
      }
      return null;
    }
  }
}

/** The RPC and its named arguments for a validated body (the edge function adds nothing of its own). `p_now` is never sent: the clock is read inside the database after the locks. */
export function rescheduleRpc(b: RescheduleBody): { fn: string; args: Record<string, unknown> } {
  const who = { p_org_slug: b.org_slug, p_booking_number: b.booking_number, p_email: b.email };
  switch (b.action) {
    case 'busy_times':
      return { fn: 'marketplace_reschedule_busy_times', args: { ...who, p_branch_id: b.branch_id, p_start_date: b.start_date, p_end_date: b.end_date } };
    case 'branch_busy':
      return { fn: 'marketplace_reschedule_branch_busy', args: { ...who, p_branch_id: b.branch_id, p_start_date: b.start_date, p_end_date: b.end_date,
        ...(b.service_id != null && { p_service_id: b.service_id }), ...(b.duration_minutes != null && { p_duration_minutes: b.duration_minutes }) } };
    case 'open_times':
      return { fn: 'marketplace_reschedule_open_times', args: { ...who, p_branch_id: b.branch_id, p_date: b.date, p_rows: toVisitRows(b.rows ?? []),
        ...(b.step_min != null && { p_step_min: b.step_min }) } };
    default:
      return { fn: 'marketplace_reschedule_booking', args: { p_org_slug: b.org_slug, p_booking_number: b.booking_number, p_email: b.email, p_idempotency_key: b.idempotency_key,
        p_new_date: b.new_date, p_new_start: b.new_start, p_professional: b.professional_id ?? null, p_expected_price: b.expected_price, p_expected_starts: b.expected_starts ?? null } };
  }
}

/** A reader (a table function) that found no booking raises BOOKING_NOT_FOUND with SQLSTATE PT404; the customer's answer is the same refusal the move gives, as HTTP 200. */
export function isNotFoundRpcError(error: { code?: string } | null | undefined): boolean {
  return error?.code === 'PT404';
}
