# ADR ZNLY-495: one request per screen

Status: PE-reviewed 2026-12-05, GO WITH CHANGES; changes below applied (PE report: `zunkireelabs-ai-office/principal-engineer/engagements/zennly/reports/2026-12-05-znly495-adr-review.md`). Design only. Design only: no code, no migrations, no commits until PE reviews and the lead passes the owner's OK.
Author: builder A, 2026-12-05. Closes with it: ZNLY-381 (dashboard Needs cap), ZNLY-458 (staff profile fan-out).
Order agreed by the owner: 495 design -> 502 (Tailwind 4) -> 495 build.

## 0. Goal, and how requests are counted

Target per screen on first visit: **<= 6 requests, <= 1.0 s ready**; each RPC **<= 200-300 ms** on the largest tenant (Nuad Thai: 10 k bookings, 3 k customers, 4 branches; plan for 10x).

How I counted (agent-browser network capture, local app, admin of the Nuad seed tenant, `npm start` dev build, one full page load per screen, OPTIONS/HEAD dropped):

- **Bootstrap** (7 requests on every full load: `users`, `platform_notices`, `notifications`, `notification_prefs`, `notification_settings`, `branches` list, `has_pin`) is paid once per session, not per screen. It is NOT in the per-screen numbers. See Open question O1.
- **Picker preload** (7-9 requests: service counts, categories, min-tier prices, recent customers, staff/service ids, transfers, customers, branch-service links, services-with-offer-pricing, membership status) runs in idle time (`PickerPreload`, ZNLY-490) and `lib/rum.js` already excludes it. Not counted.
- **Screen** = everything else. "Raw" = requests seen in the dev build, where React StrictMode runs effects twice (`dedupeFetch` only merges concurrent GETs). "Distinct" = unique request shapes, a closer match to the production build. Production counts from the lead's brief are shown where they differ.

**The dev-build counts are NOT the official "before" numbers** (PE change 7). Before/after request counts are taken on the **stage production build** (not dev), and per-screen timings the same way PE measured: role JWT, read-only, 3 runs, median, as admin/manager/staff. Re-capture on build day.

| Screen | Raw (dev) | Distinct | Lead's count | Target |
|---|---|---|---|---|
| Calendar | 20 | 19 | 24 | 1 |
| Bookings | 24 | 16 | 17 | 1-2 |
| Dashboard (Branch view) | 21 | 12 | 48 | 3 |
| Staff profile | 69 | 30 | 57-69 | 1 first paint (+1 per tab opened) |
| Customers | 12 | 9 | n/a | 1-2 |

Dashboard 48 was not reproduced: the local tenant has one branch. The 48 is probably the Business view over several branches; needs-verification.

## 1. Rules for every new RPC (apply to all five screens)

1. `LANGUAGE sql|plpgsql STABLE SECURITY INVOKER SET search_path TO 'public'`, returns `jsonb` (rows + totals together), same shape and style as migration 419 (`customer_directory_page`). First/last words: no new role logic, nothing widened.
2. Scoping comes from arguments that RLS then checks (`p_branch_id`, dates). The server derives "today", "now" and all caller flags (role, branch ids, restricted flags) itself from `auth.uid()` via the existing helpers (`get_user_org_id()`, `get_user_branch_ids()`, `caller_hides_details()`, `caller_hides_prices()`, `caller_own_booking_ids()`). **Never accept a role, org or "can see prices" argument from the browser.**
3. **Restricted logins.** Since migration 393 a restricted login (own-only calendar / hidden details / hidden prices) is blocked from the base `bookings`, `customers`, `payments`, `payment_refunds`, `booking_tips`, `product_sales` tables (each by its own policy predicate) and reads the masked `*_safe` views. The browser does this by rewriting REST URLs (`lib/restrictedReads.js`). **An RPC bypasses that rewrite**, and under INVOKER a restricted login reading a blocked base table gets no rows (safe, but an empty screen). **Rule (PE): read the `*_safe` view whenever ANY of the three restriction flags is set** (`caller_hides_details()`, `caller_hides_prices()`, own-only), base table otherwise. Do not copy one shared OR per table: the policy predicates differ per table (bookings base blocks only hides-details/hides-prices; customers base blocks own-only or hides-details; money tables block hides-prices). The views pass normal columns through unchanged and `bookings_safe` costs the same as base (4-5 ms vs 4-5 ms, PE, admin), so there is no speed reason to branch finer. One private helper per table (e.g. `_screen_bookings(...)`) shared by the five RPCs.
   Gaps the views do not cover, closed in the helper:
   - **`booking_combo_items.base_share_amount`** is money with no policy and no `_safe` view: the helper nulls it (and any price) when `caller_hides_prices()`.
   - **`waitlist_entries`** (customer name/phone, no restricted guard): **no waitlist rows go into any screen RPC**. Calendar returns only `waitlist_count`. (WaitlistPanel reading them directly is an existing gap, to be filed separately.)
   - **`product_sale_payments`** has a policy but no `_safe` view: **no screen RPC reads it** (state it in each function's header comment). If a later screen needs it, add the view first.
   - Not yet checked: `manual_blocks` labels/reasons and `staff_transfers` notes for customer names (needs-verification; mask or drop in the helper if they can hold names).
4. Existing definer pieces are reused, not copied: `bookings_safe` and friends (definer by design, lead-approved in 393), `therapist_shifts_for_range`, `get_dashboard`, `get_dashboard_insights` (already definer, migrations 391/405 check role and branch inside).
5. **Anything that seems to need SECURITY DEFINER stops for the owner.** I found none that must be definer (see flags in sections 2-3 for the two I looked hardest at: staff pay and restricted reads). If the build finds one, stop and ask.
6. Each RPC ships with `EXPLAIN (ANALYZE, BUFFERS)` as the real roles (staff, manager, admin, restricted staff) on the largest tenant's data and the plan is attached to the ticket. Baseline says admin-only EXPLAIN misses manager/staff cost.

## 2. Per screen

### 2.1 Calendar (`?view=calendar`, `useCalendarData`, `getCalendarBookings` api.js:7102)

**Today (distinct requests, in one wave plus the preload overlap):**
`branches` (hours, timezone) · `therapists` (branch staff, 2 shapes) · `rooms` · `therapist_attendance` (check-outs for range) · `therapist_attendance` (day) · `bookings` (+ nested booking_therapists, combo items, payments, refunds) · `bookings` (second shape) · `manual_blocks` · `staff_transfers` x5 (calendar rows, occurrences, 3 more shapes) · `therapist_shifts_for_range` · `waitlist_entries` · plus `branch_service_links`, `services_with_offer_pricing`, `branches.excluded_service_categories` (the screen reads services itself while the preload reads them again).

**New RPC:** `get_calendar_screen(p_branch_id uuid, p_from date, p_to date, p_light boolean default false) returns jsonb`
```
{ server_now, today,
  branch: { open_time, close_time, timezone },
  therapists: [..], rooms: [..],
  bookings: [ { ...card fields, booking_therapists[], booking_combo_items[], paid, refunded } ],   -- money keys only when prices visible
  checked_out: { "<therapistId>_<date>": check_out_time },
  attendance: [ ... day of p_from ],
  blocks: [ ... ], transfers: [ calendar rows + occurrences from ONE staff_transfers read ],
  shifts: [ from therapist_shifts_for_range (mig 443) ],
  waitlist_count }  -- count only: no waitlist rows in any screen RPC
```
- First paint: everything above. Later: the waitlist list itself (WaitlistPanel loads on open), customer phone/detail beyond the card.
- `p_light = true` returns only `bookings`, `checked_out`, `server_now` (replaces today's `reuseStatic` path used by the 60 s auto-refresh and every booking action).
- **Shifts are folded in** as `shifts[]` (the output of `therapist_shifts_for_range` for the branch and range). The baseline figure of 551 ms / 4.4 s is stale: migration 443 (ZNLY-452, set-based) is live on prod, **35 ms for 4 days, 193 ms for 30 days** (PE, MEASURED).
- Services for the card colours/picker come from `usePickerList('services', branchId)`; the screen stops fetching them (-3 requests).
- Eligibility: see 2.6.
- Requests: 20 -> **1**.

### 2.2 Bookings (`BookingsViewPanel`, `fetchBookingsForList` api.js:1229)

**Today (distinct):** `branches` hours · `bookings` (`select *` + service, therapist, room, payments, refunds, booking_therapists; **paged by `pageAllRows`, 1,000 rows per request**, so a big range is N requests) · `rooms` · `therapists` · `therapist_attendance` · `staff_transfers` · `branch_service_links`/`services_with_offer_pricing`/excluded categories (`fetchServices`) · Today view roster: `fetchAttendance`, `fetchBlocksForRange`, `fetchTransferOccurrences`, `fetchShiftsForRange`, `fetchServiceEligibility()` (whole org, BookingsViewPanel:224) · `fetchRenderedVisitTherapists` (usual therapist per customer, :242).

**New RPC:** `get_bookings_screen(p_branch_id uuid, p_from date, p_to date, p_limit int default 500, p_offset int default 0, p_with_roster boolean default false) returns jsonb`
```
{ today, branch: { open_time, close_time },
  rows: [ booking + service + therapist + room + payments[] + refunds[] + booking_therapists[] ],
  total, counts: { by_status{}, by_payment{}, owed },       -- the LifecycleStrip cards, computed on the full range, not the loaded page
  therapists: [..], rooms: [..],
  roster: { shifts[], attendance[], blocks[], transfers[], eligibility{service:[therapist]} }  -- only when p_with_roster (Today view)
}
```
- First paint: `rows`, `total`, `counts`, `branch`, `therapists`, `rooms`. Later (separate, deferred, optional 2nd request): `usual therapist per visible customer` (it needs the customer ids of the rows).
- Shifts for the Today roster are folded into `roster` (1 day, 35 ms class).
- **Decided (owner, O2):** the count cards are true totals for the selected range; the list caps at 500 rows with "Showing 500 of M" and loads more by offset. Condition: tests prove each card total equals a plain `COUNT(*)` over the same range and filters, per role including each restricted kind (section 4 (f)).
- Requests: 16 distinct (24 raw) -> **1**, plus the optional deferred usual-therapist call (**1-2**).

### 2.3 Dashboard (`dashboard-home`: `fetchDashboard`, `fetchDashboardInsights`, `fetchNeeds`, `fetchFrontDeskQueue`, `fetchSetupState`)

**Today (distinct, Branch view):** `get_dashboard` · `get_dashboard_insights` · `fetchNeeds` = **3 `bookings` reads, `.limit(1000)` each** (open / owed / pending discount: this is the ZNLY-381 silent cap; dev shows them x2 from StrictMode = 6) · `fetchSetupState` first-booking read · `branches` hours · `rooms` · services trio. Front desk view: `fetchFrontDeskQueue` = 2 reads (today limit 300, owed limit 200).

**New RPC:** `get_dashboard_screen(p_branch_ids uuid[], p_view text, p_date date default null, p_limit int default 50) returns jsonb`
```
{ today,
  needs: { total, counts: { <kind>: n }, rows: [ top p_limit by wait, each with NEEDS_COLS + booking_therapists + paid + due ] },
  queue: [ ... ],                  -- only p_view = 'frontdesk'
  floor: { hours, rooms: [..] },   -- only branch/frontdesk views
  setup: { first_booking_date, counts|null } }
```
- Fixes ZNLY-381: counts are exact (no 3x1000 cap), rows are the top N only; the UI shows "N more" from `total`.
- `get_dashboard` (KPIs) and `get_dashboard_insights` stay **separate and are called in parallel** with `get_dashboard_screen`, so the screen waits for the slowest call, not the sum. Current prod numbers (PE, MEASURED, server time as admin): `get_dashboard` **357 ms on 1 branch, 685 ms on 4**; insights **96 ms / 259 ms**. (The 1.1 s / 3.2 s in the baseline predate migration 443.) Folding them into one RPC would serialize about 950 ms, so no. **Dashboard = 3 requests**; <= 1.0 s is reachable with about 200-250 ms margin (INFERRED). Getting `get_dashboard` under 300 ms is a separate ticket, not 495.
- **Risk:** the Need classification exists twice already: `lib/dashboardNeeds.classifyNeed` (JS) and the SQL twin inside `get_dashboard branches[].needs`. The new `needs.rows` must reuse the SQL one (extract it to a shared SQL function) and not add a third copy. Parity test needed (see 4). needs-verification: I did not read the SQL twin; confirm it is extractable.
- Requests: 12 distinct (21 raw; 48 in lead's count) -> 3.

### 2.4 Staff profile (`pages/staff-detail`, `therapistProfileApi.js`) closes ZNLY-458

**Today (69 raw / 30 distinct on first load).** Grouped by where they come from:
- Header: `fetchTherapistById` (x2), `fetchTherapistWorkingHours` (x2).
- `fetchTherapistOverview` (:334): slices = `bookings` + `booking_therapists` + `booking_combo_items` (3), revenue `bookings`, attendance, hours inputs (`therapist_working_hours`, `staff_roster_overrides`), `therapist_shifts_for_range` (whole branch, to read one person), `manual_blocks`, and **`fetchTherapistEarnings` inside it**.
- **`loadEarnings` (:275) calls `fetchTherapistEarnings` again.** So the earnings chain runs twice on every open: branch staff, `staff_compensation`, `payroll_items`, `payroll_home_bookings` (whole branch month, 739 ms at Nuad) and `payroll_home_product_sales`. In the dev capture `payroll_home_bookings` appears 4 times. This is a plain duplicate, the biggest single waste, and the first thing to remove (even before any RPC).
- Attendance month, transfers, activity (`get_therapist_activity`, `therapist_history_since`), service matrix (`services`, `service_categories`, `service_therapists` branch join, 90-day `bookings`), `fetchStaffCompensation`, `fetchRosterOverrides`, `therapists_at_branch`, `znly205_link_conflicts`, `fetchTherapistsForManagement`.

**New RPCs:**
1. `get_staff_profile(p_therapist_id uuid, p_branch_id uuid, p_today date, p_month text) returns jsonb` (first paint)
```
{ therapist, working_hours[{..breaks}], overrides[], branch_staff: [{id,name}],
  overview_inputs: { slices[last+this month], revenue_rows[], attendance[], blocks/closed ranges[] },
  shifts: [ this week + look-ahead, from therapist_shifts_for_range ],
  pay: null | { compensation, last_pay_runs[], payroll_inputs:{ home_bookings[], product_sales[] } } }   -- pay only for admin / admin_viewer
```
2. `get_staff_profile_tab(p_therapist_id uuid, p_branch_id uuid, p_tab text, p_args jsonb) returns jsonb` for the lazy tabs (attendance month, activity, transfers, services matrix incl. `bookings_90d` counted per service in SQL, branch-scoped eligibility). Loaded only when the tab opens.
- First visit = **1 request**: `get_staff_profile` includes the week's shifts (`shifts[]`, the branch function is 35 ms, so the `p_therapist_id` argument is dropped). Opening a tab +1.
- **First step, before any RPC (quick win):** delete the duplicate `fetchTherapistEarnings` call (`loadEarnings` in staff-detail) so earnings run once.
- **Money (O4 agreed):** `pay.payroll_inputs` gives `tallyBookingEarnings` / `computeCommissionParts` (JS, shared with Payroll) exactly today's inputs: **raw inputs from SQL, math stays in the shared JS helpers**, parity test (profile total == Payroll run item for the same person/month) before it ships. The existing `payroll_home_bookings` is SECURITY DEFINER by design (migration 362; gate `_can_manage_branch` = manager/admin) and costs **709 ms** for one branch-month (PE), which alone breaks the 1.0 s budget. So the profile gets a **therapist-scoped SECURITY INVOKER reader**: filter first on `therapist_id = p_therapist_id OR referred_by` matching that person's name (referral commission keys on names, hence `branch_staff` stays in the result), then apply `therapist_home_on`. Target **<= 100 ms**, `EXPLAIN (ANALYZE, BUFFERS)` as admin on the Nuad data before merge. INVOKER is enough because the pay block is admin-only and admin RLS covers every booking in the org (`staff_compensation`, `payroll_items`: admin ALL, admin_viewer SELECT, org-scoped; migrations 044/054/340, VERIFIED by PE). If manager pay were ever wanted it would need DEFINER: stop for the owner.
- Role gate for `pay` is `users.role` read in SQL, **keeping today's gate unchanged** (`PAY_ROLES` = admin, admin_viewer), not an argument. Known separate bug (PE, inferred from code, not reproduced): `admin_viewer` passes `canSeePay` in JS but fails `_can_manage_branch`, so its earnings call errors and pay shows empty today. **Not part of 495**: separate ticket, the owner decides whether admin_viewer sees pay; this ADR does not fix it either way.
- Requests: 30 distinct (69 raw) -> **1** (+1 per tab).

### 2.5 Customers (`CRM/CustomersList.jsx`)

**Today:** `customer_directory_summary` · `customer_directory_page` · `customer_duplicate_candidates(p_org_id)` (x2 in dev). Already RPCs from migration 419 (SECURITY INVOKER, jsonb). Measured at Nuad: summary 298 ms, page 302 ms (baseline); both rebuild `customer_directory_rows` over every customer and booking.

**New RPC:** `customer_directory_screen(<same args as customer_directory_page>) returns jsonb`
```
{ rows, total, today, summary: { tabs, mix, spotlight, therapists, services }, duplicates_count }
```
- The rows CTE is computed **once** and feeds page + summary (today it is computed twice). The duplicates list stays lazy: first paint needs only `duplicates_count`; the list is fetched when the "Possible duplicates" panel opens (`customer_duplicate_candidates` as it is).
- Paging, filter and search afterwards keep calling the existing `customer_directory_page` (summary is org-wide and independent of them, so it is cached, see 5).
- **Acceptance for 495: one scan <= 350 ms** (PE: today page 290 + summary 314 ms, rows 255 ms; inputs are cheap: payments 23, refunds 7, bookings 19, memberships 5 ms; the time is in the CTE chain, where `cl` is scanned about 8 times with `DISTINCT ON` sorts, so single-scan lands near 260-320 ms). **No stats/trigger table.** <= 200 ms is a separate tuning follow-up (collapse into 1-2 window passes); only if a tuned scan misses on 10x seeded data does a stats table return to the owner.
- Restricted staff: `customer_directory_rows` reads base `bookings`/`payments`/`customers`, so a restricted login gets an empty Customers list today (PE). **Decided (owner): the Customers screen is hidden for restricted logins** (own-only, no-details or no-prices), not rebuilt on `*_safe`. Build: hide it in navigation, in the route/view guard (`useCanOpenView` / `AREAS`) and in the command palette, so a deep link cannot open an empty page. The RPC itself must still return nothing for them (RLS backstop); that gets a test, per restriction kind.
- Requests: 9 distinct (12 raw) -> **1** first paint (+1 per page change, as today).

### 2.6 The whole-org `fetchServiceEligibility()` reads

`fetchServiceEligibility()` (api.js:1263) is a `createSharedRead` over the **entire `service_therapists` table** (about 7.8 k rows = 8 pages on Nuad). Three callers:

| Caller | When it runs | Decision |
|---|---|---|
| `BookingsViewPanel:224` | every Today-view load | **Part of `get_bookings_screen`** as `roster.eligibility`, restricted to rows for this branch's staff plus the home-branch rows of staff transferred in (the rule `fetchServiceStaffIndex(branchId)` already uses, ZNLY-490). 0 extra requests. |
| `TherapistPeekPanel:87` | only when the peeked person is a visitor | **Scoped read, on demand.** |
| `QuickCreatePanel:322` | only when a visiting therapist is selected | **Scoped read, on demand.** |

For the two on-demand callers use one tiny new INVOKER RPC `service_eligibility_for_branch(p_branch_id uuid) returns jsonb` (`{serviceId:[therapistId]}` for that branch's staff), 1 request, indexed read, instead of `serviceTherapistRowsFor(ids)` which needs the staff ids first (an extra hop) and chunks by 100. The same SQL function is what `get_bookings_screen` and the staff-profile services tab embed, so there is one rule. `fetchServiceEligibility()` stays only for the Overall view / service management screens that truly need every branch.

**Flag (changes who is shown, do not decide):** the three callers judge "restricted" across the whole org (`homeServiceNameSet`: `!eligible[s.id] || eligible[s.id].includes(id)`), while the database guard and `fetchServiceStaffIndex` judge it **per branch** (ZNLY-418). A service listed only for another branch's staff looks "restricted, nobody here" in the whole-org map and "open to all" per branch. Scoping fixes that for visitor lists and "free now" in Bookings, but it can change who appears for a few services. Needs a lead/owner OK and a before/after diff on Nuad and Sami's data.

## 3. Security summary (per screen)

| Screen | RPC | Mode | Reads | Needs definer? |
|---|---|---|---|---|
| Calendar | `get_calendar_screen` | INVOKER | RLS + `*_safe` for restricted | No |
| Bookings | `get_bookings_screen` | INVOKER | same | No |
| Dashboard | `get_dashboard_screen` | INVOKER; keeps calling existing definer `get_dashboard*` | RLS + shared Need SQL | No (needs-verification: that the extracted Need function stays INVOKER) |
| Staff profile | `get_staff_profile`, `get_staff_profile_tab`, therapist-scoped payroll reader | INVOKER; pay gated by `users.role` in SQL | RLS (`staff_compensation`, `payroll_items` admin ALL / admin_viewer SELECT); NOT the definer `payroll_home_*` | No (PE verified the tables; existing `payroll_home_*` stay definer for Payroll). Manager pay would need definer: stop for the owner. |
| Customers | `customer_directory_screen` | INVOKER (like 419) | RLS | No |
| Eligibility | `service_eligibility_for_branch` | INVOKER | RLS on `service_therapists` | No |

Every function gets `REVOKE ALL FROM PUBLIC; GRANT EXECUTE TO authenticated`. No anon. Branch scoping: `p_branch_id` must be one the caller may read (RLS filters; additionally return an empty object, not an error with details, when the branch is not theirs).

## 4. Per-role tests (staff / manager / admin, plus restricted staff)

Add one SQL test file per RPC in `supabase/tests/` (existing pattern, `znly-NNN.sql`) and one JS parity test where a JS rule is mirrored (as `customerDirectoryParity.test.js`). Fixtures: Nuad seed tenant + a second tenant (org isolation) + a restricted staff login.

| Role | Must see | Must NOT see |
|---|---|---|
| admin | all branches of the org; money; pay block; all customers | any other org's rows |
| manager | own + extra branches only; money; **no `pay` block** | other branches' bookings/staff; staff pay |
| staff (normal) | own branch; money per `can_view_prices`; customer details per `can_view_customer_details` | other branches; `pay`; Needs for other branches |
| restricted staff, **three separate logins: own-only, no-details, no-prices** (each takes a different policy path; never one combined login) | own-only: own bookings only. no-details: masked names (`mask_person_name`) and phones (`mask_phone_digits`). no-prices: no money keys, including `booking_combo_items.base_share_amount`. | other people's rows (own-only); unmasked name/phone (no-details); any amount, payments, refunds, combo shares (no-prices); any waitlist row |
| cross-org user | nothing | everything |

Also: (f) Bookings card totals == plain `COUNT(*)` for the same range and filters, per role incl. restricted (owner's condition); (a) RPC result == the old client reads, row-for-row, per screen, per role (golden diff on seeded data, run before the old readers are removed); (b) `p_light` result == the `bookings` slice of the full result; (c) Needs rows from the SQL function == `lib/dashboardNeeds.needsOf` on the same fixtures; (d) profile pay total == Payroll run item; (e) a staff login cannot call `get_staff_profile` for a therapist of another branch and get data.

## 5. Caching and "keep old data on screen"

- No TanStack. Use what exists: `lib/sharedRead.js` (`createSharedRead`, 30 s, dropped on write and sign-out), `lib/dedupeFetch.js` (concurrent identical GETs; **POST/RPC is never merged**, so each screen RPC call must go through a `createSharedRead` keyed per args to survive StrictMode double effects and the screen + prefetch overlap), `lib/pickerData.js` (services, customers, staff lists: the screens stop fetching their own).
- One `sharedRead` per screen RPC, keyed by args (branch, range, view). A booking write calls `.invalidate()` on calendar/bookings/dashboard reads (same hook `writeBus` already gives pickers). An RPC write today only marks pickers stale; the screen reads must do the same.
- Reload keeps old data on screen: the hook keeps the last result and shows a skeleton only on first load (`p_light` refresh for the 60 s auto-refresh and booking actions).
- Prefetch the obvious next view in idle time (Calendar <-> Bookings share the branch; Staff list -> profile). Register each RPC view in `lib/rum.js` `screenForView` + `ScreenReadyProbe` (`ready` flag = RPC landed) so `screen_ready` and `request_count` report the new numbers.
- Debounce search, last request wins (existing customers pattern).

## 6. Migration numbers (proposal; lead to have PM claim them in Plane)

Checked 2026-12-05: `origin/stage` and every remote branch top out at `migration-454-booking-snapshots-on-prod.sql`; the only open PR (#533, fonts) has no migration. Proposed, one concern per file, each self-recording into `schema_migrations` (CI `check-migrations.sh`):

| No. | Content |
|---|---|
| 455 | `service_eligibility_for_branch` + `_screen_bookings` / `_screen_customers` masked-source helpers |
| 456 | `get_calendar_screen` |
| 457 | `get_bookings_screen` |
| 458 | `get_dashboard_screen` + extracted shared Need SQL function (ZNLY-381) |
| 459 | `get_staff_profile`, `get_staff_profile_tab`, therapist-scoped payroll input readers |
| 460 | `customer_directory_screen` |

Not in this range: the set-based shifts is already migration 443 (live); `get_dashboard` <= 300 ms is its own ticket. Re-check `stage` and open PRs for collisions on the day of the build (PR #413 vs the UI branch collided on 282-293 before).

## 7. Risks and flags (not decided here)

1. **Money fields.** Calendar/bookings return payments and refunds; dashboard needs carry `amount_due`; the staff profile carries commission inputs. Each must be hidden in SQL when `caller_hides_prices()`. A column present for a restricted login is a P1 leak. Parity and per-role tests above are the gate.
2. **Staff pay math.** Keep it in the shared JS helpers; do not re-implement in SQL (section 2.4). Decision for the lead if PE prefers SQL.
3. **Report readers / meaning of numbers.** (a) Bookings count cards become range totals instead of loaded-row counts; (b) eligibility becomes per-branch (can change who is listed); (c) Needs `total` becomes exact instead of capped. Each is more correct, each can change a visible number. Owner OK needed.
4. **RPC bypasses `restrictedReads`.** If a new RPC reads a base table, restricted logins see nothing (or, worse, with a definer function, everything). Single helper + a test, section 1.3 and 4.
5. **Shifts** are no longer a dependency: migration 443 is live (35 ms / 4 days, 193 ms / 30 days, PE). The remaining slow piece is `get_dashboard` (357 / 685 ms): kept separate and parallel, own ticket for <= 300 ms.
6. **Customers**: no stats table (PE); <= 350 ms single scan for 495, <= 200 ms is a tuning follow-up.
7. **Duplicate-fetch quick wins that need no RPC** (ship first, low risk; for the profile this is step one): remove the second `fetchTherapistEarnings` in staff-detail `loadEarnings` (about -12 requests); have Calendar/Bookings read services from `pickerData` (-3 each); the StrictMode-only doubles disappear in prod.
8. **Bootstrap**: see O1. **Dashboard 48** not reproduced locally.

## Decisions (lead, 2026-12-05)

- **O1** bootstrap RPC: separate ticket (PM creates it), not part of 495.
- **O2 (owner OK)** Bookings count cards are true totals for the selected range; the list caps at 500 with "Showing 500 of M".
- **O3 (owner OK)** Eligibility is per branch (ZNLY-418 rule) in Bookings, Peek and QuickCreate.
- **O4** Staff pay: raw inputs from SQL, math stays in the shared JS helpers, parity test against Payroll.
- Customers stats table (triggers): only if EXPLAIN proves it is needed, and then it is the owner's call.
- Migrations 455-460: PM claims them in Plane.
- **Owner's condition for O2:** users must always see correct data. The build needs tests proving each card total equals a plain `COUNT(*)` over the same range and filters, for admin, manager, staff and restricted logins (restricted counts only what their `*_safe` view lets them see). Added to section 4 as test (f).

## Open for the owner

- Admin_viewer pay (separate ticket, not 495).

(Decided by the owner: the Customers screen is hidden for restricted logins, see 2.5.)

## Open questions (answered above, kept for history)

- O1. The 7-9 bootstrap requests every full load pays (users, notices, notifications x3, branches, has_pin) are outside "<= 6 per screen". Do you want a `get_app_bootstrap` RPC under this ticket, or its own?
- O2. Bookings cap (500?) and wording of "Showing N of M" (section 2.2).
- O3. Per-branch eligibility behaviour change (section 2.6) OK?
- O4. Staff profile pay math: raw inputs + shared JS (proposed) or SQL.

## Not checked

(After PE review: shifts, dashboard, payroll and customers timings are now PE's prod numbers. Still not done: EXPLAIN as a restricted login, the `classifyNeed` SQL twin, `manual_blocks`/`staff_transfers` text for customer names, admin_viewer bug reproduction, network/PostgREST overhead.)

Prod captures and the 10x data plan; EXPLAIN of any new function (nothing is written yet); the SQL twin of `classifyNeed`; RLS and definer status of `payroll_home_*`, `staff_compensation`, `payroll_items`; whether restricted staff can open the Customers screen; the Business view with several branches.
