# Reschedule free times: the three service_role wrappers (ZNLY-786, migration 521)

For ZMKT-109. A customer moving their own unpaid marketplace booking must see their old slot as free. The marketplace calls these
with the **service_role** key from an edge function (never from the browser; `anon` / `authenticated` cannot execute them).

Each call carries the customer's proof of ownership: `p_org_slug`, `p_booking_number`, `p_email`. The server resolves the visit with the
cancel's rule (`marketplace_cancel_booking`, migration 519): the booking's `marketplace_owner_email` equals `lower(btrim(p_email))`, same
studio, a moved booking leads to the row that stands now (`moved_to_id`), rows staff added to the visit (no owner) go with it, a second
owner makes the visit nobody's. The customer's **whole visit** (every row) stops counting as busy; nothing else changes.

## Not found: one answer for every reason

Unknown number, wrong email, unknown or inactive studio, another studio's booking, a desk booking, all rows cancelled, a row in progress /
completed / no show, a visit with nothing open to move, an empty email. The answer never says which.

| Wrapper | Not-found answer |
|---|---|
| `marketplace_reschedule_open_times` | `{"success": false, "error_code": "BOOKING_NOT_FOUND", "message": "We could not find this booking."}` |
| `marketplace_reschedule_busy_times` | an exception: message `BOOKING_NOT_FOUND`, SQLSTATE `PT404`, detail `We could not find this booking.` (PostgREST: HTTP 404, `{"code":"PT404","message":"BOOKING_NOT_FOUND",...}`) |
| `marketplace_reschedule_branch_busy` | the same exception |

The slug and the booking number are case-sensitive: pass them verbatim, as the customer's cancel does (an UPPER-CASE slug or a lower-case number is "not found").
In the PostgREST 404 body the PT404 text sits under the key `details` (plural), not `detail`.

The two list readers raise instead of returning an error object: a table function cannot return one, and an empty list would read as
"nothing is busy". Note for the Time step: do not read an empty list as not-found; only `PT404` means not found.

Not decided here (reschedule slice 2 and 3): paid or locked bookings, the cut-off time, the studio's on/off switch. These wrappers only
answer "what is free for this customer's own visit".

`public_quote_visit` needs no wrapper: the quote has no busy read (it prices and chains rows only), so the customer's own time already quotes.

## Shapes

### `marketplace_reschedule_open_times(p_org_slug, p_booking_number, p_email, p_branch_id, p_date, p_rows, p_step_min DEFAULT 30)` returns jsonb
Same as `public_get_open_any_times(p_org_slug, p_branch_id, p_date, p_rows, p_step_min)`, with the three ownership arguments first.
Success `{"success": true, "times": ["09:00", "09:30", ...]}`; the public refusals (`INVALID_STEP`, `INVALID_DATE`, `ORG_NOT_ENABLED`, ...) are the
same objects, after the ownership check passed.

### `marketplace_reschedule_busy_times(p_org_slug, p_booking_number, p_email, p_branch_id, p_start_date, p_end_date)` returns table
Same columns as `public_check_therapist_bookings_range`: `therapist_id uuid, busy_date date, start_time time, duration_minutes int, source text`.
A branch that is not active returns no rows (as the public reader). Range limit 90 days (as the public reader).

### `marketplace_reschedule_branch_busy(p_org_slug, p_booking_number, p_email, p_branch_id, p_start_date, p_end_date, p_service_id DEFAULT NULL, p_duration_minutes DEFAULT NULL)` returns table
Same columns as `public_check_branch_bookings_range`: `booking_date date, start_time time, duration_minutes int, room_id uuid, therapist_gender text,
gender_preference text, counts_as_online_capacity boolean, source text`. With a service and a duration it also returns the `no_staff` rows (studios that
enforce staff availability); the customer's own booked time is not counted there either.

## What the customer's visit no longer blocks
- the named person's bookings (direct rows, companion rows, combo steps), unassigned online bookings, the same person's bookings at other branches;
- the "any professional" search (`open_times`) and the room / capacity rows (`branch_busy`), including the `no_staff` set.
Everyone else's bookings, blocks, leave, shifts and closed days count exactly as in the public reads.

## Internals (for review)
`_public_check_therapist_bookings_range_impl`, `_online_busy_day`, `_public_check_branch_bookings_range_impl` each have a variant with one more
argument, `p_exclude_visit uuid` (a visit key: `bookings.visit_id`, or the booking's own id when it has no visit). The old signature is kept as a
one-line call of the variant with NULL, so every other caller, grant and test is unchanged. `_online_open_any_times` is the body of
`public_get_open_any_times` with the exclude; the public function calls it with NULL. The new signatures are executable by `service_role` only.
With `p_exclude_visit` NULL (every public read) the visit is never looked up (`_public_visit_rows` is not called): the two plpgsql readers set `v_ex` to
`'{}'`, and in the branch reader both uses of its `ex` CTE (the room-row `NOT EXISTS`, and the `no_staff` set's OVERLAP-label test) sit behind a
`p_exclude_visit IS NULL OR` / `p_exclude_visit IS NOT NULL AND` guard, so the CTE is never read and no anti-join is built. Results are byte-identical
to stage's; `supabase/tests/znly-786.sql` counts the lookups (`pg_stat_get_xact_function_calls`) over the therapist, branch, `no_staff` (enforce on),
Any-day and busy-day public reads and fails if one makes a lookup.

## Speed (CLAUDE.md rule 10), local, ~200k bookings in one org (3 branches, 36 staff, 2 years), warm, mean of 60 runs
| Read | before (stage) | after, nothing excluded | after, visit excluded |
|---|---|---|---|
| busy day (Any search input) | 3.6 ms | 3.3 ms | 3.2 ms |
| therapist range read, 14 days | 4.8 ms | 5.3 ms (old signature) / 4.7 ms (new, NULL) | 4.4 ms |
| branch / room read, 30 days | 2.7 ms | 2.5 ms | 2.1 ms |
| Any day read, 1 day | 7.0 ms | 6.0 ms | 6.5 ms |
| branch read with service + 60 min, staff availability enforced (`no_staff`, 30 days; run once in `scripts/perf/znly-786-explain.sql`) | 257 ms | 250 ms | 261 ms |
Indexes used: `idx_bookings_date` (bookings of the branch and days), `idx_booking_therapists_booking` (index-only, companion rows),
`idx_bookings_visit_id` + `bookings_pkey` (the visit lookup, BitmapOr), `idx_manual_blocks_branch_date`. No index was added.
Re-measured for the QE fix (public reads, nothing excluded; minimum of 60 to 150 warm calls, 3 interleaved rounds, stage vs this migration): therapist
range 14 days 3.6 vs 3.8 ms (the one extra function layer), branch / room 30 days 1.8 vs 1.8 ms, busy day 3.6 vs 3.6 ms, Any day 6.1 vs 6.1 ms.
The `no_staff` figure is the existing cost of that set (migration 474); excluding the visit does not change it.
