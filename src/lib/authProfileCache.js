// Short-lived share of "who is the signed-in user + their users row" (see getAuthenticatedUser in services/api.js).
// Kept in its own module so AuthContext can clear it on sign-out without importing the whole API layer.
import { clearCalendarStatic } from './calendarStaticCache';
import { invalidateSharedReads } from './sharedRead';

// ZNLY-526: 2 min, not 30 s: the calendar ticks every 60 s, so a 30 s keep re-read `users` on EVERY tick (~1 of 5 idle requests). A change made in this tab (staff access) drops it at once;
// a change another admin makes reaches an open tab within this time (2 min, short on purpose: it decides masked reads; RLS enforces it server-side regardless), and a token refresh (hourly) re-reads it anyway.
export const TTL_MS = 2 * 60 * 1000;
let entry = null; // { key, at, promise }

/** The in-flight or recent lookup for this user+token, or null. */
export function getCachedAuthProfile(key) {
  return entry && entry.key === key && Date.now() - entry.at < TTL_MS ? entry.promise : null;
}
export function setCachedAuthProfile(key, promise) { entry = { key, at: Date.now(), promise }; }
/**
 * ZNLY-454: the profile AuthContext just read (same users row, same moment) answers the api layer's own lookup, so it is not read twice at start-up.
 * Only the SAME columns loadAuthenticatedUser reads are copied (role + the ZNLY-411 access flags come from this one row), keyed by user AND token like the lookup.
 */
export const narrowAuthProfile = (p) => ({ id: p.id, role: p.role, branch_id: p.branch_id, org_id: p.org_id, calendar_visibility: p.calendar_visibility, can_view_customer_details: p.can_view_customer_details, can_view_prices: p.can_view_prices });

// The profile read AuthContext has in flight right now (null when none). A lookup that starts at the same moment waits for it instead of reading the same row again.
let pending = null; // { userId, promise }
export function setPendingProfile(userId, promise) {
  const mine = { userId, promise };
  pending = mine;
  const clear = () => { if (pending === mine) pending = null; };
  promise.then(clear, clear);
}
export const getPendingProfile = (userId) => (pending && pending.userId === userId ? pending.promise : null);

export function seedAuthenticatedUser(user, accessToken, p) {
  if (!user?.id || !accessToken || !p || p.id !== user.id) return;
  const profile = narrowAuthProfile(p);
  setCachedAuthProfile(`${user.id}:${accessToken}`, Promise.resolve({ user, profile, error: null }));
}
/** Drop the lookup only if it is still this one (a failed lookup must not stay cached). */
export function dropCachedAuthProfile(promise) { if (entry?.promise === promise) entry = null; }
// ZNLY-530: an own-only login's linked team member (therapists.user_id), kept as long as the profile: opening one booking asked it 3 times.
let linked = null; // { userId, at, promise }
/** The linked-therapist read for this user, shared for TTL_MS; `read` runs only on a miss. A failed read is not kept (the caller fails closed). */
export function cachedLinkedTherapist(userId, read) {
  if (!(linked && linked.userId === userId && Date.now() - linked.at < TTL_MS)) {
    const mine = { userId, at: Date.now(), promise: Promise.resolve(read()) }; // a PostgREST builder re-runs on every .then: settle it once
    linked = mine;
    const drop = () => { if (linked === mine) linked = null; };
    mine.promise.then((r) => { if (r?.error) drop(); }, drop);
  }
  return linked.promise;
}
/** Forget everything: after anything that can change the user's own role/visibility, and on sign-out. */
export function invalidateAuthenticatedUser() {
  entry = null;
  linked = null;
  pending = null;
  invalidateSharedReads(); // shared lists (ZNLY-454) must not outlive the user who read them
  clearCalendarStatic(); // the calendar's saved team/rooms/hours depend on the same user + visibility (ZNLY-372)
}
