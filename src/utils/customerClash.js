import { samePhone } from './phone';

// ZNLY-463: typing a NEW customer whose phone or email already belongs to someone. Saving would find that customer and overwrite
// their name, so the form blocks and offers "Use <name>". Duplicate emails exist (no DB constraint): when more than one customer
// matches we list them all and never pick the first. One helper for package, voucher and membership.
const lower = (v) => String(v || '').trim().toLowerCase();
const digitCount = (v) => String(v || '').replace(/\D/g, '').length;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** `phone` = E.164 ("+97798…") or null; `email` as typed. Returns null, or { kind: 'phone' | 'email', customers, message }. Phone wins over email. */
export function customerClash(customers, { phone = null, email = '' } = {}) {
  const list = customers || [];
  const byPhone = phone && digitCount(phone) >= 7 ? list.filter((c) => c.phone && samePhone(c.phone, phone)) : [];
  const e = lower(email);
  const byEmail = e ? list.filter((c) => lower(c.email) === e) : [];
  const [kind, hits] = byPhone.length ? ['phone', byPhone] : byEmail.length ? ['email', byEmail] : [null, []];
  if (!kind) return null;
  const message = hits.length > 1
    ? `This ${kind} is on ${hits.length} customers. Pick one.`
    : `This ${kind} belongs to ${hits[0].full_name}.`;
  return { kind, customers: hits, message };
}
