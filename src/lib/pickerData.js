// ZNLY-474: ONE shared, ready-before-open store for the lists pickers show (services, customers, recent customers, staff eligibility).
// Before this every picker fetched on mount, so its first options always waited for the network (150-200 ms per request on prod).
//  - stale-while-revalidate: a read answers at once from memory; an old entry refreshes in the background and the list updates when it lands;
//  - key = kind + user + branch + safe-view flag (a manager, a staff and a restricted login never share a list; a branch switch never shows the old branch);
//  - a write (seen by lib/dedupeFetch -> writeBus) refreshes the lists it can change; any rpc write marks everything stale;
//  - memory only: never written to disk (customer names / phones must not outlive the session); sign-out / user change clears it (onInvalidateAll).
import { useEffect, useState, useSyncExternalStore } from 'react';
import { onDataWrite, READ_RPC } from './writeBus';
import { onInvalidateAll } from './sharedRead';
import { isReadingViaSafeViews } from './restrictedReads';
import { useOptionalAuth } from '../contexts/AuthContext';
import { fetchServices, fetchCustomersLightweight, fetchRecentCustomerIds, fetchServiceStaffIndex, fetchServiceBookingCounts, fetchServiceCategoryOrder, fetchServiceMinTierPrices, fetchServiceComboPrices, fetchDiscountApprovers, searchCustomers as searchCustomersOnServer } from '../services/api';

const STALE_MS = 5 * 60 * 1000; // older than this, the next read refreshes it in the background (still shown at once). Own edits refresh it sooner (writes below); this only catches other people's.
import { demoServices, demoCounts } from './demoServices';
const RECENT_SHOWN = 8; // CustomerPickRow SHOWN
const entries = new Map(); // `${kind}|${scope}` -> { snap, at, gen, stale, promise, subs, load, kind }
const EMPTY = Object.freeze({ data: null, complete: false });

const unwrap = (r) => { if (r?.error) throw r.error; return r?.data ?? null; };
// How each list is read. (branchId, onPartial) -> data. A failure rejects: the old data stays, nothing broken is cached.
export const LOADERS = {
  services: (b) => fetchServices(b).then(unwrap).then(demoServices),
  customers: (b, onPartial) => fetchCustomersLightweight(b, { onPartial }).then(unwrap),
  recent: (b) => fetchRecentCustomerIds(b, RECENT_SHOWN).then(unwrap),
  eligibility: (b) => fetchServiceStaffIndex(b || null).then(unwrap), // ZNLY-490: a branch = that branch's rows only; no branch (Overall view) = the whole org, as before
  approvers: () => fetchDiscountApprovers().then(unwrap), // ZNLY-495: the Discount tab's approver list (per user, not per branch)
  // ZNLY-320 extras the service picker needs (MOST BOOKED counts, category order, tier prices). A failure of any one = empty for it: no group, no error on screen.
  serviceExtras: (b) => Promise.all([fetchServiceBookingCounts(b), fetchServiceCategoryOrder(), fetchServiceMinTierPrices(), fetchServiceComboPrices()])
    .then(([c, o, t, k]) => ({ counts: demoCounts(c?.data || []), categoryOrder: o?.data || {}, tiers: t?.data || {}, combos: k?.data || null })), // ZNLY-611: combos null = not loaded (a combo then shows no price, never its own)
};
// every list is per branch (ZNLY-490: staff eligibility too, one branch's rows; '' = the whole org when there is no branch).
const scopedBranch = (kind, branchId) => (kind === 'approvers' ? '' : branchId || ''); // approvers are per user, not per branch

export const scopeOf = (userId, kind, branchId) => `${userId || 'anon'}|${scopedBranch(kind, branchId)}|${isReadingViaSafeViews() ? 1 : 0}`;
const keyOf = (kind, scope) => `${kind}|${scope}`;

function entryFor(kind, scope, branchId) {
  const k = keyOf(kind, scope);
  let e = entries.get(k);
  if (!e) { e = { key: k, kind, branchId: scopedBranch(kind, branchId), snap: EMPTY, at: 0, gen: 0, epoch: 0, seq: 0, stale: false, promise: null, subs: new Set() }; entries.set(k, e); }
  return e;
}
const publish = (e, data, complete) => { e.snap = { data, complete }; e.subs.forEach((cb) => cb()); };

/** Start (or join) the read for this entry. Resolves with the data; the store updates for every subscriber. */
function refresh(e, { force = false } = {}) {
  const fresh = e.snap.complete && !e.stale && Date.now() - e.at < STALE_MS;
  if (fresh && !force) return Promise.resolve(e.snap.data);
  if (e.promise && !force) return e.promise;
  const gen = e.gen;
  const epoch = e.epoch;
  const seq = ++e.seq;
  const run = Promise.resolve()
    .then(() => LOADERS[e.kind](e.branchId, (partial) => { if (e.epoch === epoch && !e.snap.complete) publish(e, partial, false); }))
    .then((data) => {
      if (e.promise === run) e.promise = null;
      if (e.epoch !== epoch || e.seq !== seq) return data; // cleared meanwhile (sign-out / user change) or superseded by a newer read: never publish it
      e.at = Date.now();
      e.stale = gen !== e.gen; // a write landed while this read ran: it may predate it, so it stays stale (an exact table write refreshes via flush; an rpc waits for the next read). Never re-read from here: a loader's own rpc would loop.
      publish(e, data, true);
      return data;
    }, (err) => { if (e.promise === run) e.promise = null; throw err; });
  e.promise = run;
  return run;
}

/** Warm one list (idle preload / hover). Never throws; resolves when the read ends. */
export function preloadPicker(kind, userId, branchId) {
  if (!userId || (kind !== 'eligibility' && kind !== 'approvers' && !branchId)) return Promise.resolve();
  return refresh(entryFor(kind, scopeOf(userId, kind, branchId), branchId)).catch(() => {});
}

/** Preload everything the booking pickers need for this user + branch. */
/** Resolves when every list has landed (or failed). */
export function preloadPickers(userId, branchId) {
  return Promise.all(['services', 'serviceExtras', 'customers', 'recent', 'eligibility', 'approvers'].map((kind) => preloadPicker(kind, userId, branchId)));
}

// Sign-out / user change: forget every list. A mounted picker keeps its (now empty) entry and reads again; the rest are dropped.
export function clearPickerData() {
  [...entries.entries()].forEach(([k, e]) => {
    e.epoch += 1; e.promise = null; e.stale = false; e.at = 0; e.snap = EMPTY;
    if (e.subs.size) { e.subs.forEach((cb) => cb()); refresh(e).catch(() => {}); } else entries.delete(k);
  });
}
onInvalidateAll(clearPickerData);

// ---- write invalidation -------------------------------------------------------------------------------------------
// READ_RPC (the read RPC names that are not writes) lives in lib/writeBus, shared with the screen reads in services/api.
const KIND_BY_TABLE = [
  [/^customers?(_|$)|^memberships?$|^membership_/, ['customers']],
  [/^bookings?(_|$)/, ['recent']],
  [/service|offer|categor|branch|price|campaign/, ['services', 'serviceExtras', 'eligibility']],
  [/^therapists?(_|$)|^staff_|^users$/, ['eligibility', 'approvers']],
];
function kindsForWrite(url) {
  const m = url.match(/\/(?:rest|functions)\/v1\/(rpc\/)?([a-z0-9_-]+)/i);
  if (!m) return null; // not a data write (auth, storage...)
  if (m[1] && READ_RPC.test(m[2])) return null;
  if (m[1] || url.includes('/functions/v1/')) return { all: true };
  const hit = KIND_BY_TABLE.find(([re]) => re.test(m[2]));
  return hit ? { kinds: hit[1] } : null;
}
let timer = null;
const pending = new Set();
function flush() {
  timer = null;
  const todo = [...pending]; pending.clear();
  todo.forEach((e) => { if (entries.get(e.key) === e && (e.subs.size || e.snap.complete || e.promise)) refresh(e, { force: true }).catch(() => {}); });
}
export function invalidateForWrite(url) {
  const w = kindsForWrite(url);
  if (!w) return;
  entries.forEach((e) => {
    const hit = w.all ? true : w.kinds.includes(e.kind);
    if (!hit) return;
    e.gen += 1; e.stale = true; // anything read before this write is stale; an in-flight read will re-read
    // An exact table write refreshes now (debounced) so the next open already has the new row. An rpc / function write (which may in fact be a read, so it
    // could repeat forever) only marks stale: the list refreshes lazily on the next picker mount, still shown at once. A missing READ_RPC entry costs at most
    // one background refresh per open, never a loop or a storm.
    if (!w.all) pending.add(e);
  });
  if (pending.size && !timer) timer = setTimeout(flush, 60);
}
onDataWrite(invalidateForWrite); // a GET / HEAD count (the sidebar's badge reads bookings) is not a write: it must not mark the recent-customers list stale

// ---- React ----------------------------------------------------------------------------------------------------------
const NONE = { subscribe: () => () => {}, get: () => EMPTY };

/**
 * { data, ready } for a picker list. `data` is null until the first read lands, then it is there at once on every later open.
 * `ready` is false while only the first page of a long list has arrived (see fetchCustomersLightweight onPartial).
 * `enabled` false = no read (e.g. a caller that already has the list).
 */
export function usePickerList(kind, branchId, enabled = true) {
  const auth = useOptionalAuth();
  const userId = auth?.profile?.id || auth?.user?.id || null;
  const on = enabled && (kind === 'eligibility' || kind === 'approvers' || !!branchId);
  const scope = scopeOf(userId, kind, branchId);
  let src = NONE;
  if (on) {
    const e = entryFor(kind, scope, branchId);
    src = { subscribe: (cb) => { e.subs.add(cb); return () => e.subs.delete(cb); }, get: () => e.snap };
  }
  const snap = useSyncExternalStore(src.subscribe, src.get, src.get);
  useEffect(() => {
    if (!on) return;
    const e = entries.get(keyOf(kind, scope));
    if (e) refresh(e).catch(() => {});
  }, [on, kind, scope]);
  return { data: snap.data, ready: snap.complete };
}

/**
 * While the customer list is still loading, typing asks the server instead (one bounded request: name or phone, 8 rows),
 * so a search never says "no match" just because the list has not finished. `active` false = no request.
 * Returns { rows, pending }: rows are { id, full_name, phone } of the CURRENT term only.
 */
export function useServerCustomerSearch(branchId, q, active) {
  const term = (q || '').trim();
  const [got, setGot] = useState({ term: '', rows: [] });
  const wanted = active && term.length >= 2 && !!branchId;
  useEffect(() => {
    if (!wanted) return undefined;
    let live = true;
    const t = setTimeout(() => {
      searchCustomersOnServer(branchId, term, 8).then((r) => { if (live) setGot({ term, rows: r?.data || [] }); });
    }, 120);
    return () => { live = false; clearTimeout(t); };
  }, [wanted, term, branchId]);
  return { rows: wanted && got.term === term ? got.rows : [], pending: wanted && got.term !== term };
}

/** The list as it is right now ({ data, complete }), without subscribing. For tests and non-React callers. */
export function peekPicker(kind, userId, branchId) {
  return entries.get(keyOf(kind, scopeOf(userId, kind, branchId)))?.snap || EMPTY;
}
