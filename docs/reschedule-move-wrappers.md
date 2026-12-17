# Customer reschedule: the move and its edge function (ZNLY-793, migration 525)

For the marketplace lead. Everything goes through ONE edge function, `marketplace-reschedule` (this repo, `supabase/functions/marketplace-reschedule/`). It is thin: it checks the caller and the shape of the body, calls one database function and returns its answer. Deployed by hand after migration 525 is in the target's ledger (not before: the function calls 525).

- **URL**: `POST <supabase url>/functions/v1/marketplace-reschedule`, header `Authorization: Bearer <MARKETPLACE_SELF_SERVICE_SECRET>` (the cancel's secret). The caller vouches that `email` is the signed-in customer's verified address.
- **Case and spaces**: `org_slug` and `booking_number` are matched exactly (the number is only trimmed; `bk-...` in lower case is NOT found). `email` is trimmed and lower-cased.
- **Marketplace must not show "Reschedule" until 525 is live** on that studio's database, and only when the lookup says `reschedule.can_reschedule` (524).

## HTTP answers (all actions)
| HTTP | body | when |
|---|---|---|
| 200 | the answer below | success, and every business refusal (`success:false`, `error_code`) |
| 200 | `{success:false, error_code:'BOOKING_NOT_FOUND'}` | a reader found no such booking for this customer (one answer for every reason) |
| 404 | `ORG_NOT_ENABLED` | the studio is unknown, inactive or has online booking switched off |
| 503 | `{success:false, error_code:'RETRY'}` | the database asked for a retry (two requests at once: 40001, deadlock, key race). **Send the same request again with the SAME `idempotency_key`.** |
| 400 | `MISSING_FIELD` / `INVALID_JSON` | the body is wrong (message says which field) |
| 401 | `UNAUTHORIZED` | bad secret |
| 500 | `UNEXPECTED_ERROR` / `SERVER_MISCONFIGURED` | a bug or a missing secret; show a generic error and do not retry blindly |

## Actions

### `busy_times`, `branch_busy`, `open_times`: free times that ignore the customer's OWN booking (migration 521)
Bodies: see `supabase/functions/_shared/marketplace.ts` (`validateRescheduleBody`) and `docs/reschedule-free-times-wrappers.md` (PR #646).
- `busy_times` `{branch_id, start_date, end_date}` -> `{success:true, action, rows:[{therapist_id, busy_date, start_time, duration_minutes, source}]}`
- `branch_busy` `{branch_id, start_date, end_date, service_id?, duration_minutes?}` -> `{success:true, action, rows:[{booking_date, start_time, duration_minutes, room_id, therapist_gender, gender_preference, counts_as_online_capacity, source}]}`
- `open_times` `{branch_id, date, rows:[{service_id, therapist_id?}], step_min?}` -> `{success:true, times:['09:00','09:30',...]}` (15 or 30 minute steps). **This one answers "can ANY person do it": use it for "Any available". For a NAMED person use `busy_times` (that person's busy list) and offer the start times with no overlap.**
- No such booking for this customer -> 200 `BOOKING_NOT_FOUND`.

### `move`
Request:
```json
{ "action": "move", "org_slug": "...", "booking_number": "BK-20261220-0007", "email": "a@b.test",
  "idempotency_key": "<uuid>", "new_date": "2026-12-22", "new_start": "10:30",
  "professional_id": "<uuid> | null", "expected_price": 900,
  "expected_starts": ["2026-12-20T10:00"] }
```
- `booking_number` may be ANY number the customer was ever given for this booking (the first email's, one from the middle of the chain, the current one): all resolve to the booking that stands for it now.
- `professional_id`: **full mode** (one service, one person): the person, or `null` = "Any available" (the booking becomes an unassigned online booking, like a booking made with Any). **`date_time_only` mode** (combo, couple, 2+ staff on one service, or a visit of several services): send `null`; any person is refused with `DATE_TIME_ONLY`. Each step keeps its own person, slice and room; the whole visit shifts by one amount (the first service lands on `new_date`/`new_start`).
- `expected_price`: what the customer was shown as the total of the open services AFTER the move (final amount: base minus discount). The database compares it with what it is about to write.
- `expected_starts`: the start of every open service the customer was looking at, `YYYY-MM-DDTHH:MM`, Kathmandu wall clock, any order (as in the cancel). Optional but send it: it catches "the studio changed this booking meanwhile".
- `idempotency_key`: a new UUID per customer decision. A retry of the SAME request (also with the OLD booking number) returns the first answer with `replayed:true` and writes nothing. A key already used for another booking -> `IDEMPOTENCY_KEY_CONFLICT`.

Success (HTTP 200):
```json
{ "success": true, "replayed": false,
  "booking_number": "BK-20261222-0003",            // the NEW number
  "previous_booking_number": "BK-20261220-0007",   // the number the customer called with (for "was / now")
  "visit_id": "<uuid>",
  "start": "2026-12-22T10:30:00+05:45", "end": "2026-12-22T11:30:00+05:45",   // first start, last end, studio's zone
  "professional": { "id": "<uuid|null>", "name": "Asha" },                      // first row's main person; id/name null = Any
  "services": [ { "name": "Haircut", "start": "2026-12-22T10:30:00+05:45", "professional": "Asha" } ],  // one per service; per STEP for a combo, per PERSON for a couple/2-staff booking
  "price": { "old": 900, "new": 900, "changed": false },
  "moves_left": 1 }
```
The booking gets a **new booking number** (the old row is cancelled and points to the new one; the lookup lists only the new one). The status is carried over (Confirmed stays Confirmed, Pending stays Pending). Nothing is paid, nothing is charged, no payment or refund row is created.

Refusals (HTTP 200, `{success:false, error_code, message, ...}`, nothing written):
| code | when | extra |
|---|---|---|
| `BOOKING_NOT_FOUND` | unknown number, not theirs, made at the desk, another studio's, cancelled (all the rows), a visit with two owners. One identical answer | |
| `ORG_NOT_ENABLED` | (HTTP 404) studio unknown/inactive/online booking off | |
| `RESCHEDULE_OFF` | the studio's reschedule switch is off | |
| `TOO_LATE` | inside the studio's cutoff | `deadline` |
| `NOT_UPCOMING`, `STARTED`, `LOCKED` | the booking's state (past, under way, day closed) | |
| `PAID` | any payment on the visit | |
| `MOVE_LIMIT` | the customer already moved this booking twice | |
| `DATE_TIME_ONLY` | a person was sent for a combo/couple/2+ staff/multi-service booking | |
| `TIME_GONE` | the new time is taken, the person is busy/blocked/off, closed day, outside the studio's hours, in the past, or the Any capacity is full | |
| `TOO_FAR_AHEAD` | the date is further ahead than the studio takes bookings (the branch's advance window) | |
| `PRICE_CHANGED` | the price for this choice differs from `expected_price` | `new_price`, `old_price` |
| `BOOKING_CHANGED` | the studio changed the booking since `expected_starts` | `current_starts` |
| `IDEMPOTENCY_KEY_CONFLICT` | the key was used for another booking | |
| `BAD_INPUT` | a missing/invalid value, or a person who cannot be booked online / does not do this service | `field` |

Notes for the marketplace:
- **`ALREADY_CANCELLED` is never returned by the move**: a cancelled booking is `BOOKING_NOT_FOUND`. It only appears in the lookup's `reschedule.reason` and the check.
- **`PRICE_CHANGED`**: show `new_price`, and if the customer agrees send the move again with `expected_price = new_price` and a NEW key. Nothing is ever charged silently.
- **`RETRY` (503)** is the only answer that means "ask again with the same key". After `TIME_GONE`, re-read the free times and let the customer pick again (new key).
- **The cap counts only the customer's own moves** (2 per booking). A staff move never uses one, so a studio can move a booking any number of times; after staff moves the customer still has the moves they had left. `moves_left` in the reply is the customer's remaining moves.
- **The studio sees** the history line "Rescheduled by customer on Zennly" (the actor reads "System" until ZNLY-781) and ONE inbox item "Customer rescheduled" (type `booking_rescheduled_by_guest`, same people as a guest cancel). The moved booking shows as unseen in the inbox (intended).
- **Shortcut / NOT_MARKETPLACE**: the lookup answers rows that can never move (cancelled, completed, no-show, single-row) from the row itself, with the same answer the check would give. `NOT_MARKETPLACE` (made at the desk, or a visit with a second owner) is shown as no Reschedule; the move answers it as `BOOKING_NOT_FOUND`.
- **"Any available" and the studio's online capacity**: a studio can cap how many unassigned (Any) online bookings may overlap. `open_times` does not know that cap, so for such a studio a time it offers can still end as `TIME_GONE` on the move (the same happens to a NEW Any booking today). Handle `TIME_GONE` by refreshing the times.

## Why a new row gets a fresh `visit_id` (for readers of the data)
An older booking can have `visit_id` NULL. When the customer moves it, the new row gets a fresh uuid `visit_id` (later copies, also staff ones, carry it) and the request row keeps that key, so the 2-move cap cannot reset. It is NOT the old booking's id: staff visit functions read a key that equals a booking id as that booking, so the calendar's `visitKey` of the moved row would land on the cancelled old row. Bookings made online or at the desk in multi-service studios already carry a `visit_id` on single-service bookings, so a `visit_id` on a one-row booking is not new.
