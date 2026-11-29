# Zennly performance: budgets and how we measure them

Owner's goal: Zennly is the fastest app in its class and stays that way as tenants grow. Plan: `temp_ss/plan-412-performance-architecture.md` (ZNLY-412). Rule: fix our own code and DB first, free tools next, paid last.

## Budgets (p75, prod)
| Metric | Budget |
|---|---|
| Screen shows its data, warm | ≤ 1.0 s |
| First load, new phone on 4G (LCP) | ≤ 2.5 s |
| Click response (INP) | ≤ 200 ms |
| Any RPC / query, as the real role with RLS on | ≤ 200 ms (reports ≤ 500 ms) |
| Requests to open a screen | ≤ 6 once the bootstrap is cached (today ~13-25) |
| JS before the first screen | ≤ 300 KB gzip |
| Must hold at 10× today's biggest tenant | 100k bookings, 30k customers, 10 branches |

## Real-user monitoring (ZNLY-457)
PostHog only, prod only: staging and local have no key, so every call below is a no-op there (in `npm start` the events are printed to the browser console as `[rum] …`). `autocapture` and `capture_pageview` stay off. Sampling: every event; lower `SAMPLE_RATE` in `src/lib/rum.js` when traffic grows.

### Events
| Event | When | Properties |
|---|---|---|
| `$web_vitals` (PostHog's own) | LCP, INP, CLS, FCP, TTFB per page view | PostHog's standard properties. Needs "Web vitals" switched on in the PostHog project settings (Settings → Web vitals), otherwise the SDK sends none. |
| `screen_ready` | once per screen, when its first wave of requests has landed and none was in flight for 120 ms | `screen`, `ms`, `cold` (true = first screen of a full page load, measured from navigation start; false = measured from the view switch), `request_count` (Supabase requests since the navigation), `org` (slug), `role`, `branch_count`, `connection` (effectiveType), `ready_basis`, `timed_out` (only if it never went quiet within 20 s) |
| `slow_request` | any Supabase request that took over 2,500 ms (headers received; includes retries) | `path` (query dropped, ids → `:id`, max 4 segments, e.g. `/rest/v1/rpc/get_dashboard`), `ms`, `protocol` (`h2`/`h3`), `first_burst` (started within 3 s of navigation), `ok`, `screen`, `cold`, `connection` |

Screens: `dashboard`, `calendar`, `bookings`, `staff` (therapists list and its tabs), `staff_profile`, `customers`, `customer_profile`, `day_close`, `payroll`, `reports/<view>`, `settings`; any other dashboard view is `view/<view>`.

**`screen_ready` is a lower bound of "data painted".** It uses one uniform definition for every screen, the same "settled" definition as the 28 Nov prod baseline (`temp_ss/perf-412/baseline.md`), so the numbers compare. It does not wait for React to render the rows. A screen that has its own "first data is on screen" flag can opt in with `<ScreenReadyProbe screen="…" ready={flag} />` (then `ready_basis` = `screen_flag`).

**Known limit (shortcut):** a `?view=` switch to an uncached lazy panel can under-read. The panel has its own Suspense boundary, so the 120 ms quiet window can pass while its JS chunk is still downloading and no Supabase request is in flight yet. Route-level probes (`staff_profile`, `customer_profile`) and cold loads are not affected: they mount only after their chunk has loaded. Upgrade: that panel passes `ready` to `ScreenReadyProbe`.

**Privacy:** no names, phones, emails, booking numbers, customer ids or amounts in any property. The org slug and role are the only identifiers (already sent by `setGroup`/`identify`). Paths are normalised in `normalizePath` (unit-tested).

> needs-verification: the `$web_vitals` event and `$web_vitals_*_value` property names are from the posthog-js docs/types; confirm them against the first real prod events before building insight 3.

### Dashboard "Zennly speed" (build in PostHog; insights are SQL/HogQL-free trends)
1. **Screen speed, p75 per screen:** Trends → `screen_ready` → Math: property value (p75) of `ms` → breakdown by `screen`; filter `cold = false` (warm). Duplicate with `cold = true` for cold loads.
2. **Per tenant:** same insight, breakdown by `org`.
3. **Web vitals:** `$web_vitals` p75 of `$web_vitals_LCP_value` and `$web_vitals_INP_value`, plus CLS/FCP/TTFB; breakdown by `connection` if present, else by `$device_type`.
4. **Stalls per day:** Trends → `slow_request` → total count per day, breakdown by `path`.
5. **% of loads with a stall (settles ZNLY-453):** Funnel/Formula: unique `$session_id` with `slow_request` where `first_burst = true` ÷ unique `$session_id` with `screen_ready` where `cold = true`.
6. **Split by connection type:** breakdown insights 1 and 5 by `connection`.
7. **Protocol check:** `slow_request` breakdown by `protocol` (is the stall HTTP/3-only?).

Weekly review: any screen whose warm p75 is over budget gets a ticket.
