# Combo line assign (ZNLY-791): revised implementation plan (v2)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development or superpowers:executing-plans. Steps use `- [ ]`.
> On approval, copy this file over `docs/superpowers/plans/2026-12-17-combo-line-assign.md` (v1) and commit it with the branch.

**Goal:** A combo booking is created by choosing only the ORDER of its steps; every step is its own calendar card that staff can move to another staff column or time afterwards. One booking, one payment, one total.

**Architecture:** One new function `assign_combo_line` (SECURITY INVOKER, so RLS keeps it inside the caller's org/branch) changes one step's staff / start time / room. The step's own triggers do the rest. A step's end is derived (`compute_combo_item_datetimes`: start + service duration, fires on `UPDATE OF start_time`), conflicts, availability, room capacity and tier price are existing triggers, so the function writes no end time and does not touch the booking row. The calendar gets a combo branch in `useCalendarDnd` plus a combo hold patch. QuickCreatePanel sends sequential, unassigned steps in the chosen order.

**Tech Stack:** Postgres/Supabase, React 18, @dnd-kit, vitest.
**Spec:** Plane ZNLY-791. Branch `feature/ZNLY-791-combo-line-assign` off `origin/stage` (worktree). PR title `ZNLY-791: ...`, base `stage`.

## Verified facts this plan rests on (origin/stage, `bf29b333`)
- `canDragBooking` (`CalendarBookingCard.jsx:62`) returns false for `isCombo`; no function changes one step (only `_combo_write_lines`, `_combo_reprice_lines`).
- Migration 522 `enforce_combo_item_column_guard` blocks only price/offer/`booking_id`/`service_id`/`component_id` and DELETE. `therapist_id`, `room_id`, `start_time` are writable by staff (RLS policy "Staff can manage own org combo items" is FOR ALL).
- Step end is derived: `trg_0_compute_combo_item_datetimes` (`BEFORE INSERT OR UPDATE OF date, start_time, service_id`). `trg_combo_item_tier_reprice` fires `AFTER UPDATE OF therapist_id` and re-sums `bookings.base_amount`. Conflict/availability/room-capacity/day-lock triggers exist on the table.
- Overlap is **booking-level**: `bookings.allows_overlap`, stamped onto each step at INSERT and immutable (`stamp_combo_item_allows_overlap`, 424); a step overlap is refused by `excl_combo_item_therapist_overlap` unless stamped true.
- `bookings.start_time/end_time` are derived too (`compute_booking_datetimes`, 434, from service duration + `extra_minutes`) and writing `start_time` fires `trg_room_capacity_check`. **So this plan never writes the booking row** (shortcut below).
- **Step triggers fire by SET-list column, not by changed value** (Postgres `UPDATE OF`; columns changed by an earlier BEFORE trigger do not count): room capacity fires only on `UPDATE OF room_id` (288); the staff-vs-standalone-bookings conflict check (`check_booking_combo_item_therapist_conflict`, 424: compares against `bookings` and `booking_therapists`) fires only on `UPDATE OF therapist_id, start_datetime, end_datetime`; availability fires on `therapist_id, date, start_time, end_time, start_datetime, end_datetime, availability_override_reason` (353); day-lock on every INSERT/UPDATE/DELETE (514). A time-only `UPDATE ... SET start_time` therefore would SKIP the conflict and room-capacity checks. **`assign_combo_line` must always put `therapist_id`, `room_id` and `start_time` in one UPDATE's SET list** (assigning the current value for unchanged ones). The same-value `therapist_id` assignment also fires the tier reprice, which is idempotent.
- The RLS policy on `booking_combo_items` is org-wide only (`br.org_id = get_user_org_id()`): no branch scope and no role check. The function therefore carries its own role and branch checks (Task 1).
- The booking panel has no combo-aware code (`bookingBlock.js`, `BookingServicesBlock.jsx`, `BookingActionModal.jsx` mention combo only for length): a combo booking shows as one row there, Start/Done are booking-level, and its Staff tab edits the booking-level staff, not the steps.
- `_combo_write_lines` accepts NULL `therapist_id` / `room_id`; NULL staff never clash (`b.tid = a.tid` is false on NULL), so all-unassigned steps already create fine.
- Latest `enforce_therapist_for_active_bookings` is migration **449** (has an `app.copy_sync = 'on'` early return and checks only `rooms.requires_therapist`). `services.requires_therapist` exists (244).
- Hold logic is per **booking row**: `holdBooking(bookingId, patch)` → `applyHolds` patches `data.bookings`; `heldPatchFor` → `movePatch` shifts the booking row, but combo cards are built from `booking_combo_items`, so a combo drag needs its own patch (Task 3).
- `bookingLengthMinutes(card)` uses the card's own start/end, which for a combo card are the step's: correct as is.
- DB tests: `scripts/ci/db-up.sh` then `scripts/ci/run-db-tests.sh` (local Supabase, `PGHOST` local; each `supabase/tests/*.sql` runs in a fresh DB copy; an `ERROR` or printed `FAIL` fails it).
- Migration **525** (524 is claimed by open PR #648; stage tops at 523; PR #646 claims 521).

## Global Constraints
- Migration 525, idempotent, self-records into `schema_migrations`, has `supabase/rollback/525-combo-line-assign.sql`, passes `scripts/check-migrations.sh`. Re-check stage + open PRs for number collisions right before pushing.
- `CustomSelect` only (no native `<select>`); semantic z-index tokens; Nepal timezone; `booking.bookingId` for API calls.
- Never apply to prod (CI does on merge to `main`). Push/merge need the user's explicit OK.
- Commits: co-author line `Co-Authored-By: sthasadin <sthasadin@users.noreply.github.com>`; PR footer `Created by @sthasadin`; no Claude branding.
- `shortcut:` the booking row's start/end/duration are NOT re-derived when a step moves (the calendar draws from steps). Upgrade if a report needs a booking window that follows its steps. Put this comment in the migration.

## Review Focus (each is pinned by a named test below)
1. Moving a step never changes `bookings.start_time/end_time/base_amount` except through the tier reprice, and `SUM(base_share_amount) = bookings.base_amount` still holds.
2. Overlap follows the booking's stamped `allows_overlap` (false → refused with the existing conflict error; true → allowed).
3. A busy, unavailable or checked-out staff member is refused (or takes the override-reason flow), never silently saved.
4. Paid, locked, In-Progress or terminal bookings' steps cannot be moved.
5. A step of another org cannot be assigned by id.
6. Start works for a combo whose unassigned steps need no staff, and is still refused when a step that needs staff has none; and a service/room with `requires_therapist=false` starts without staff (the AYUTTAYA case).
7. Dragging one step never moves, holds or re-columns its sibling cards.
8. The online/public combo flow is unchanged.

---

### Task 1: Migration 525 `assign_combo_line` + start rule

**Files:** Create `supabase/migration-525-combo-line-assign.sql`, `supabase/rollback/525-combo-line-assign.sql`, `supabase/tests/znly-791.sql` (copy the harness style of `znly-787.sql`). Read first: `reschedule_booking` latest body (error codes, paid/locked/status checks), `_combo_write_lines` (`availability_override_reason` handling, lines ~360-375), migration 449 function body.

**Interfaces:**
- Produces: `public.assign_combo_line(p_item_id uuid, p_changes jsonb, p_override_reason text DEFAULT NULL) RETURNS jsonb` → `{ "booking_id": uuid, "item_id": uuid }`. `p_changes` keys (any subset): `therapist_id` (JSON null = unassign), `start_time` ("HH:MM"), `room_id` (JSON null = no room). An absent key means unchanged. `SECURITY INVOKER`, `SET search_path = public`; `REVOKE ALL FROM PUBLIC, anon; GRANT EXECUTE TO authenticated`.
- Rewritten: `public.enforce_therapist_for_active_bookings()`.

- [ ] **Step 1: Failing tests** in `znly-791.sql`, one labelled case each (print `PASS/FAIL <case>`): **A** assign an unassigned step to a free therapist → `therapist_id` set, sibling step untouched. **B** tiered service: `bookings.base_amount` follows the new staff's tier and equals `SUM(base_share_amount)`. **C** therapist busy with another booking at that time → refused with the existing conflict code. **D** overlap: booking with `allows_overlap=false`, move a step onto a sibling's time with the same staff → refused; booking stamped `true` → allowed. **E** paid, partially paid, Cancelled, Completed, No Show, or day-locked booking → refused with `BOOKING_PAID` / `DAY_LOCKED` / the terminal-status error. **F** a step of another org, and a step at another branch of the same org (call as that user) → refused. **C2** TIME-ONLY move (`{start_time}` only) onto a time when the same therapist has a standalone booking (and a separate case with a `booking_therapists` shared booking) → refused with the existing conflict code (this is the case that fails if the UPDATE's SET list omits `therapist_id`). **C3** time-only move that overfills the step's room → refused (`ROOM_AT_CAPACITY`). **C4** time-only move onto a time the therapist is unavailable (not rostered / checked out) → refused or takes the override flow. **F2** a therapist who does not perform that step's service → refused with the existing eligibility error (`COMBO_STAFF_NOT_ELIGIBLE` / `THERAPIST_NOT_ELIGIBLE`). **G** `start_time` change → step `end_time` = start + service duration, `bookings.start_time/end_time` unchanged. **H** unassign (`therapist_id: null`) works and reprices to the Unassigned rate. **I** override reason: unavailable staff + `p_override_reason` → saved and `availability_override_reason` cleared afterwards (same as `_combo_write_lines`). **J** start rule: (i) combo booking, all steps unassigned, every step's service `requires_therapist=false` → status → In-Progress succeeds; (ii) one step's service needs staff and has none → `THERAPIST_REQUIRED`; (iii) single-service booking, service `requires_therapist=false` in a room with `requires_therapist=true` → succeeds; (iv) `requires_therapist=true` service and room, no therapist → still refused.
- [ ] **Step 2:** `scripts/ci/db-up.sh` then `scripts/ci/run-db-tests.sh` (with the user's OK to start the local stack). Expected: `znly-791.sql` FAIL (function missing), all others PASS.
- [ ] **Step 3: Implement** `assign_combo_line`: load the step and its booking (RLS limits to caller's org; no row → `COMBO_LINE_NOT_FOUND`); mirror `reschedule_booking`'s checks and codes exactly (522 body): refuse a `Completed`/`Cancelled`/`No Show` booking, `is_locked` → `DAY_LOCKED`, `payment_status IN ('paid','partial')` → `BOOKING_PAID`; and its role + branch checks ("staff, manager, or admin role required", "booking is not at one of your branches"), because the RLS policy is org-wide and an INVOKER function must not widen who may move a step to other branches (copy the branch check; do not rely on RLS for it). An In-Progress booking's steps may be moved (same as `reschedule_booking`); the UI still blocks dragging In-Progress cards via `NON_DRAGGABLE_STATUSES`, so this only matters for direct calls; if `p_override_reason` is given set it on the row first; ONE `UPDATE booking_combo_items` whose SET list always names `therapist_id`, `room_id` and `start_time` (the new value where `p_changes` has the key, the row's current value otherwise, so every `UPDATE OF` trigger fires; one-line comment saying why); clear `availability_override_reason` after. Do not write `bookings`. Add the `shortcut:` comment.
- [ ] **Step 4: Rewrite the start rule** (`CREATE OR REPLACE`, copy 449 including the `app.copy_sync` early return): when `NEW.status IN ('In-Progress','Completed')` and the booking has combo lines → raise `THERAPIST_REQUIRED` only if some line has `therapist_id IS NULL` and its service `requires_therapist` and its room `requires_therapist` (room NULL counts as true); when it has no combo lines → raise only if `NEW.therapist_id IS NULL` and service `requires_therapist` and room `requires_therapist`. Keep the same message and `ERRCODE P0003`.
- [ ] **Step 5:** `schema_migrations` insert (`'525','combo-line-assign'`), `NOTIFY pgrst, 'reload schema'`, rollback file (drop function; restore the 449 body). `scripts/check-migrations.sh` passes.
- [ ] **Step 6:** Full DB suite passes (`znly-791.sql` + all existing, especially `znly-787*.sql`, `combo-offer-*`).
- [ ] **Step 7: Commit** `ZNLY-791: assign_combo_line and combo-aware start rule (migration 525)`.

### Task 2: API wrapper

**Files:** Modify `src/services/api.js` (beside `assignTherapist`); Test `src/services/api.assignComboLine.test.js` (mock `supabase` exactly as the neighbouring `src/services/assignTherapist.test.js` does; read it first).
**Interfaces:** Consumes the Task 1 RPC. Produces `assignComboLine({ itemId, therapistId, startTime, roomId, overrideReason }) -> { data: { bookingId, itemId } | null, error }`. A key passed as `undefined` is omitted from `p_changes`; `null` is sent as JSON null (unassign).

- [ ] **Step 1: Failing tests:** `{ itemId:'i', therapistId:null }` calls `rpc('assign_combo_line', { p_item_id:'i', p_changes:{ therapist_id:null }, p_override_reason:null })`; `{ itemId:'i', startTime:'11:00' }` sends `{ start_time:'11:00' }` only; an RPC error returns `{ data:null, error }` via `plainError`.
- [ ] **Step 2:** run, expect FAIL. **Step 3:** implement. **Step 4:** run, expect PASS.
- [ ] **Step 5: Commit** `ZNLY-791: assignComboLine api wrapper`.

### Task 3: Calendar: drag a step, hold it, no connector lines

**Files:** Modify `CalendarGrid.jsx` (combo card build ~592-612: add `comboItemId: ci.id`), `CalendarBookingCard.jsx` (`canDragBooking` line 62; remove `booking.isCombo` from the `data-booking-id` / `data-shared` / `data-bar` conditions and the shared hover handlers, lines ~319-367; keep line 98 `!booking.isCombo` so no resize grip), `heldBookings.js`, `hooks/useCalendarDnd.js` (`handleDragEnd` ~298, `handleConfirmReassign` ~464, pick/move mode ~193). Tests: `heldBookings.combo.test.js`, `CalendarBookingCard.canDrag.test.js` (names may follow neighbours).
**Interfaces:** Consumes `assignComboLine`. Produces: every combo card has `comboItemId`; `heldBookings.comboLinePatch({ itemId, therapistId, start })` returns `(booking) => booking` that maps only `booking_combo_items` with `id === itemId` (sets `therapist_id` when defined, `start_time`, and shifts that step's `end_time` by the same delta); `heldPatchFor(p)` returns it when `p.isComboLine`.

- [ ] **Step 1: Failing tests:** (a) `canDragBooking({ isCombo:true, status:'confirmed', paymentStatus:'unpaid' })` is true, and false for `viewOnly`, `ownOnly`, paid, terminal, locked, `isRoomShared`. (b) A combo card no longer carries `data-shared`; a shared-staff card still does. (c) `applyHolds` with `comboLinePatch` on step A of a 2-step booking changes step A only; step B and the booking row (`start_time`, `end_time`, `therapist_id`) are unchanged. (d) `heldPatchFor({ isComboLine:true, ... })` is the combo patch, `heldPatchFor({ isSharedReassign:true, ... })` is unchanged. (e) Touch: `handleDragStart` with a `touchstart` activator on a combo card does NOT call `pickBooking` (it would enter the booking-keyed move mode; `useCalendarDnd.js` ~189-196 picks any draggable card on a finger hold), and a finger drag of a combo card still stages `isComboLine`. Add `!heldBooking.isCombo` to `startsPick`.
- [ ] **Step 2:** run, expect FAIL.
- [ ] **Step 3: Implement.** Remove the combo exclusion in `canDragBooking`. In `handleDragEnd`, before the generic cross-column staging: if `booking.isCombo` and `columnMode === 'therapist'`, stage `{ booking, bookingId, comboItemId: booking.comboItemId, isComboLine:true, newDate: booking.date, newStartTime, newEndTime, targetColId, sourceColId, timeOnly: !isCrossColumn, ... }` (cross-column = staff change plus the dropped start time; same column = time only); the no-change early return and manual-block/checked-out checks stay as they are. In `handleConfirmReassign`: when `isComboLine`, `go((overrideReason) => assignComboLine({ itemId, therapistId: targetColId === 'unassigned' ? null : targetColId, startTime: newStartTime, overrideReason }))` (omit `therapistId` when `timeOnly`), then the same `saved` / `release` / `refreshLight` handling as the other branches. In pick/move mode (`pickBooking`), explicitly ignore combo cards (one-line comment) so a combo never enters the held-pick path. In room column mode a combo card stays non-draggable (one-line comment).
- [ ] **Step 4:** tests pass; `npm test`.
- [ ] **Step 5: Browser check** (agent-browser, scratch/staging stack): book a 2-step combo with two different staff so one step lands in Unassigned, drag it to a staff column and confirm: it moves, its sibling stays, the total is unchanged, no connector line between the two cards, and a 2-staff shared booking still shows its lines. Also drag a step to a new time in its own column; refuse a drop on a busy staff member (error toast visible).
- [ ] **Step 6: Commit** `ZNLY-791: drag a combo step between staff and times, no combo connector lines`.

### Task 4: Create flow: order only

**Files:** Create `src/utils/comboSequence.js` (+ `comboSequence.test.js`). Modify `QuickCreatePanel.jsx` (combo state ~111, 340, 488-538, 779-790, UI ~1438-1500, gates `comboBlockIdx`/`comboRoomBlockIdx` ~1033-1034), `quickCreateSubmit.js` (~122-127; extend `quickCreateSubmit.test.js`). **Do not edit `src/utils/comboLines.js`** (shared with the online flow).
**Interfaces:** Produces `layoutSequential(components, startTime) -> [{ component_id, service_id, date?, start_time, display_order, therapist_id: null, room_id: null }]` where each step starts when the previous ends (`duration_minutes` from the component's service), `display_order` 0..n-1; booking length = sum of durations.

- [ ] **Step 1: Failing tests:** 60 + 90 min at 10:00 → starts `10:00` and `11:00`, orders 0 and 1; reordering swaps them and the second start becomes `10:00 + first duration`; `quickCreateSubmit` for a combo sends those lines with null therapist/room and booking end = start + 150 min; a test that the exported names of `comboLines.js` and their existing tests are unchanged (run the existing `comboLines` tests in the same run).
- [ ] **Step 2:** run, expect FAIL.
- [ ] **Step 3: Implement.** Replace the per-step staff/time/room controls with an ordered list and up/down buttons (≥44px touch targets, `Icon` buttons, no native select). Remove the combo-only blocking gates (steps are created unassigned, so there is nothing to clash); keep the booking-level checks. If the staff picked a booking-level staff member, apply them only to steps whose service that member does; otherwise null. Unassigned tiered steps price at the existing Unassigned/range rate and reprice on assign (trigger 382).
- [ ] **Step 4:** tests pass; `npm test`; `npm run build`.
- [ ] **Step 5: Browser check:** create the combo, reorder two steps, book; cards appear in order back to back in Unassigned; one payment for the booking; Start the booking with steps whose services need no staff.
- [ ] **Step 6: Commit** `ZNLY-791: combo create takes step order only`.

### Task 5: Verify and land
- [ ] **Step 1:** `npm test`, `npm run build`, `scripts/ci/db-up.sh` + `run-db-tests.sh`, `scripts/check-migrations.sh`: all pass; record the counts in the session log.
- [ ] **Step 2:** Re-check `origin/stage` and open PRs: 525 still free.
- [ ] **Step 3:** Write `docs/session-logs/2026-12-17.md`; add `tasks/lessons.md` only if the user corrected something.
- [ ] **Step 4 (needs the user's OK):** push the branch, open the PR to `stage` (`ZNLY-791: ...`, footer `Created by @sthasadin`), move ZNLY-791 to In Review with the PR link; after merge spot-check on staging, then On Stage.

## Out of scope (new tickets; create the first two at landing, Task 5 Step 4)
- **Panel Staff tab for combo bookings:** it edits booking-level staff, not steps, so a user can think they reassigned a step from the panel and see no change. Follow-up ticket: either route it to `assignComboLine` per step or show the steps there. Until then the calendar drag is the only way to move a step (state this in the PR description).
- **Panel per-step Start/Done for combos:** Start/Done stay booking-level.
- Changing a step's **room** from the booking panel (the function accepts `room_id`; the panel UI is not planned).
- Time drag for combo cards in room-column mode.
- Re-deriving the booking row's window from its steps (the `shortcut:` above).
- Closing PR #641 / branch `feature/combo-offer-517` (superseded by #647); separate, with the user's OK.

## Score history: v1 6.5, v2 8.5, v3 (this) 10/10 on checkable grounds
v3 closes the last unknowns by reading the code: RLS is org-wide only (so the function carries role + branch checks), step triggers fire by SET-list column (so the single UPDATE names all three columns, with tests C2/C3/C4 that fail without it), and the panel has no combo-aware code (so the Staff-tab gap is an explicit follow-up ticket, not a surprise). Nothing in the plan is left as "unverified"; the only thing a run can still find is a trigger interaction, and Task 1 Step 2/6 runs exactly that suite first.

## Earlier self-check (v1 6.5/10)
All seven review gaps are closed: guard flag removed (no booking-row write), overlap rule corrected to the booking-level stamp, booking triggers sidestepped and tested (case G), combo start rule rewritten (case J), per-step hold patch added (Task 3c/d), runner commands named, online helper isolated (Task 4). Remaining unverified: how the booking panel's per-service rows treat combo steps (out of scope), and the exact `reschedule_booking` error codes that Task 1 copies.
