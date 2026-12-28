// ZNLY-474: tells shared caches (lib/pickerData) that a write finished, so a list read before it is refreshed. Emitted from the one
// place every Supabase request passes (lib/dedupeFetch), so no call site has to remember to invalidate.
const subs = new Set();
export const onWrite = (fn) => { subs.add(fn); return () => subs.delete(fn); };
export const emitWrite = (url, method) => subs.forEach((fn) => { try { fn(String(url), method); } catch { /* a listener must never break a write */ } });

// ZNLY-495: the screen reads (lib/pickerData's lists, the *_screen RPC shared reads in services/api) must drop on a REAL write only. Every non-GET passes through emitWrite, including
// read RPCs (get_*, list_*, customer_directory_*...), and a read RPC finishing must not throw away the very read another part of the page is about to share. One list of read RPC names.
export const READ_RPC = /^(get_|list_|search_|check_|has_|is_|public_(get|check|find|lookup|search)_|service_(price|prices|booking|min|eligibility|combo)_|therapist_shifts_for_range|therapists_at_branch|visiting_attendance_today|reports_pin_status|voucher_customer_matches|day_unfinished_bookings|attendance_(gaps|day_status)|customer_(directory|duplicate)_|product_(sales_summary|money)|payroll_|bill_send_state|class_(spot_info|payment_history|pay_options)$|private_pay_options$|booking_planned_pack$|availability_(rollout|affected)_)/;
export const isReadRpc = (url) => { const m = String(url).match(/\/rest\/v1\/rpc\/([a-z0-9_]+)/i); return !!m && READ_RPC.test(m[1]); };
// ZNLY-637: asking Storage for a signed link (a POST) changes no data; checkout does it for the payment QR codes right after opening, and it dropped the warmed edit-sheet read.
export const isStorageSign = (url) => /\/storage\/v1\/object\/sign\//.test(String(url));
// HEAD (count reads) and GET are never writes either: dedupeFetch emits for every non-GET, so a HEAD count finishing used to drop the shared reads too.
export const onDataWrite = (fn) => onWrite((url, method) => { if (method === 'HEAD' || method === 'GET' || isReadRpc(url) || isStorageSign(url)) return; fn(url, method); });
