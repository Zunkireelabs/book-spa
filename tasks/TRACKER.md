# Zennly WebApp tracker

> **Generated from Plane by `/project-pm sync`. Do not edit by hand.** Plane (project **Zennly WebApp**, key `ZNLY`) is the source of truth.

Last synced: **2026-12-15** by Project Manager · 368 open tickets (epics excluded: ZNLY-1, ZNLY-2, ZNLY-3, ZNLY-4, ZNLY-5, ZNLY-6, ZNLY-7, ZNLY-8, ZNLY-9, ZNLY-10, ZNLY-11, ZNLY-83, ZNLY-366, ZNLY-514)

---

## Flags from the last sync
- **Urgent/high with no owner:** ZNLY-759, ZNLY-755, ZNLY-754, ZNLY-751, ZNLY-745, ZNLY-694, ZNLY-685, ZNLY-669, ZNLY-619, ZNLY-479, ZNLY-336, ZNLY-335, ZNLY-256, ZNLY-213, ZNLY-196, ZNLY-183, ZNLY-179, ZNLY-18, ZNLY-15, ZNLY-14, ZNLY-13.

## In progress
| Ticket | Owner | Priority | What |
|---|---|---|---|
| ZNLY-491 | Sadin | high | First load on a phone is 6.9 s (budget 2.5 s): 1 MB of fonts never cached (.ttf, no-store), 405 KB hero JPEG, entry JS +120 KB gzip in 6 days with no gate |
| ZNLY-646 | Sadin | high | 642a: price_for_booking + quote_booking_price + server reprice trigger + booking_price_corrections log + parity tests (migration 499) |
| ZNLY-652 | Sadin | high | Seoul lock + retire: lock (authenticator read-only) → API shut after 24 h with zero client requests → delete after a restore-tested dump |
| ZNLY-412 | Sadin | medium | Speed of the remaining slow screens: measure on prod, fix the slowest |
| ZNLY-580 | — | medium | Save Assistant chats so the Assistant tab can list past chats |
| ZNLY-642 | Sadin | medium | Booking price set by the server: move service change + booking create pricing into RPCs |
| ZNLY-508 | Sadin | none | Login loads only its own code: split the 546 KB entry JS so login LCP ≤ 3.5 s (ZNLY-412 step H) |
| ZNLY-566 | — | none | Fix BoardUI components (UI fixes, separate from stack-upgrade batch 4) |

## In review / on stage
| Ticket | Owner | Priority | State | What |
|---|---|---|---|---|
| ZNLY-14 | — | high | In Review | PR #30: move PIN login service-role usage to Edge Function |
| ZNLY-95 | Sadin | high | On Stage | project-pm upgrade: "what's mine / what's urgent", handoff-by-ticket, auto state moves, token rules, generated tracker, .mcp.json |
| ZNLY-121 | Sadin | high | On Stage | Customer booking flow shows every date "Full" at Sanepa (local, after migrations 324–327) |
| ZNLY-306 | Sadin | high | On Stage | QC: Services settings (phone) — the services table squeezes each service name onto about 5 lines |
| ZNLY-405 | Sadin | high | On Stage | Add more services inside New booking (each with its own staff and time) |
| ZNLY-487 | Sadin | high | On Stage | Calendar: a full card with no room for the service line drops ALL icons (unpaid, alert, online) with no +N |
| ZNLY-490 | Sadin | high | On Stage | Picker preload runs inside every full page load: +25 requests on Nuad, light screens 50–200% slower on refresh, RUM screen_ready reads high |
| ZNLY-494 | Sadin | high | On Stage | Prod sends PostHog events to the wrong project: Zennly-prod has had no events since 16 Aug, so real-user speed data (ZNLY-457) is invisible |
| ZNLY-496 | Sadin | high | On Stage | Fix supabase/tests/znly-235.sql: test bookings use the UTC date, so 'Database tests' CI fails 05:45–24:00 NPT |
| ZNLY-497 | Sadin | high | On Stage | Customer login: profile must be scoped to the business in the URL (cross-business sign-in) |
| ZNLY-215 | Sadin | medium | QC Accepted | Managers may only grant the Staff role, and only at their own branches; Manager/Admin roles are admin-only (owner decision 16 Nov) |
| ZNLY-40 | Sadin | low | On Stage | Retire stale docs now superseded by Plane |

## Todo
| Ticket | Owner | Priority | What |
|---|---|---|---|
| ZNLY-238 | Sadin | urgent | PLAN: integrate Zennly Marketplace (customer-facing booking) with the Zennly business app |
| ZNLY-13 | — | high | Renumber colliding migration-289 (PR #413 vs PR #415) |
| ZNLY-66 | Sadin | high | UI/UX Upgrade (feat/ui-port-from-clinicmd) |
| ZNLY-135 | Sadin | high | Notification pop-ups + sound for new bookings and things that need attention (discuss first) |
| ZNLY-159 | Sadin | high | Reports redesign: 17 reports in 5 groups, Start here row, headline vs last period, ✦ flags |
| ZNLY-179 | — | high | Attendance judged against branch hours, not the therapist's roster (late/early, scheduled, assumed hours) |
| ZNLY-183 | — | high | Attendance numbers ignore the branch "Expect check-in" switch: unmarked rostered days are "counted present" on the Attendance page but "not marked" in reports |
| ZNLY-195 | Sadin | high | Fresha audit + Zennly gap map (feature list, UX, flows, logic, outreach/automation) |
| ZNLY-245 | Sadin | high | Sami's onboarding: import the Fresha export (staff, customers, services, products) into production, rehearsed and reconciled |
| ZNLY-265 | Sadin | high | Mobile QC: every screen responsive and polished at phone width (start: checkout dialog overlaps when keyboard opens) |
| ZNLY-280 | Sadin | high | Payment Breakdown: no repeated numbers on a closed day, highlight the cash figure that matters, "of which" lines under the methods, whole-rupee money everywhere |
| ZNLY-341 | Sadin | high | Marketplace data readiness: Sami's hours 09:00–20:00 (staging + prod), missing branch phones, Nuad branches with no staff/rooms, run readiness report on staging + prod |
| ZNLY-367 | Sadin | high | Prod perf audit: calendar, branch switch, customers, business report, list pages |
| ZNLY-453 | Sadin | high | Find and fix the 3–9 s start-up freezes (users/organizations calls stall together on about 1 load in 10) |
| ZNLY-464 | Sadin | high | Prod clean-up: link old guest packages and vouchers to customer profiles |
| ZNLY-465 | Sadin | high | Unique email per business + duplicate-email AI insight |
| ZNLY-486 | Sadin | high | Delete tenant khems-cleaning from prod (full delete) |
| ZNLY-599 | Sadin | high | Bookings screen still 95–105 ms on prod after 569 (target ≤55); PE profiling the remaining cost by plan node |
| ZNLY-619 | — | high | Two-staff bookings: all the commission goes to the primary therapist |
| ZNLY-647 | Sadin | high | 642b: change_booking_service RPC + quote in the UI + drop the client price from reschedule |
| ZNLY-669 | — | high | Money alarm: scheduled prod check fails when any booking has net paid > due (all tenants) |
| ZNLY-670 | Sadin | high | A partial payment over several services drops the leftover |
| ZNLY-694 | — | high | With staff overlap not allowed, dragging a booking onto a taken slot saves a double booking (no refusal, no note) |
| ZNLY-745 | — | high | The assistant_chats table grants include TRUNCATE |
| ZNLY-751 | — | high | Anon can read every organizations column (billing_pan, billing_legal_name…) for active orgs: RLS policy "Anonymous can read active organizations" + table SELECT grant |
| ZNLY-753 | Sadin | high | Postgres segfaults on "permission denied for function": check whether staging/prod are exposed (anon → /rpc/<revoked fn>) |
| ZNLY-754 | — | high | record_membership_payment has no idempotency/attempt key: a lost answer can only be flagged as unconfirmed, not resolved (add p_idempotency_key like record_booking_payment) |
| ZNLY-755 | — | high | record_group_payment (booking panel / calendar / Bookings list): a lost answer shows a plain failure, so staff may collect twice; show it as unconfirmed and resolve it via the attempt key |
| ZNLY-17 | — | medium | Flip STAGING_DOMAIN to dev-app.zennly.io and verify stage health check |
| ZNLY-130 | Sadin | medium | Calendar header shows "From Lazimpat" instead of "Here <window>" for a visiting therapist |
| ZNLY-136 | Anish | medium | Group booking (Fresha-style): book multiple people, one shared slot, one checkout |
| ZNLY-172 | Sadin | medium | Therapist inner page: redesign the Customers, Services and Attendance tabs (after ZNLY-170) |
| ZNLY-175 | Sadin | medium | Therapist inner page: outcomes bar total counts upcoming bookings that sit in no bucket |
| ZNLY-176 | Anish | medium | Locations page under Setup — list, add, edit branch (incl. per-day opening hours) |
| ZNLY-180 | — | medium | Attendance worked time rounded to 0.1 h before display (1 h 32 min shows as 1 h 30 min) |
| ZNLY-260 | — | medium | Four in-shell high-fidelity mockup redraws (team member panel, service pricing, checkout invoice dialog, calendar + waitlist) |
| ZNLY-413 | Sadin | medium | Service reminders over WhatsApp / email / SMS: audit and improve |
| ZNLY-659 | — | medium | Discount cap: a therapist-only reassign or combo reprice can lower base_amount and leave the discount above 50% |
| ZNLY-661 | — | medium | Quiet hours: staff logins skip the hours read (branches=[]), and an older read can overwrite a newer one |
| ZNLY-671 | Sadin | medium | A hidden-price staff login sees NPR 0 under Today's services |
| ZNLY-675 | Sadin | medium | Part-paid booking: the Payment tab shows no payment rows and no Correct payment, so a down-correction can't be reversed in the UI |
| ZNLY-679 | Sadin | medium | A cancelled refunded booking shows 'To pay NPR 0 · Not paid yet' and no refund line in the panel |
| ZNLY-680 | Sadin | medium | Sales › Daily by-method counts every refund as Cash (the dashboard Close card splits them), so the two screens disagree by any card refund |
| ZNLY-684 | — | medium | Checkout shows a saved member discount twice on a non-main service |
| ZNLY-702 | Sadin | medium | Own-bookings-only staff can move their own booking (read from bookings_safe, write to bookings) |
| ZNLY-717 | Sadin | medium | ZNLY-707 remainder: c6 (507 check-out/transfer pre-checks at the slice start), (d) the "5 min shorter" drag writes nothing, (e) stage booking left In-Progress |
| ZNLY-725 | — | medium | About 30 server refusal codes have no errorGuide catalog entry, so calendar refusals show the generic card |
| ZNLY-729 | — | medium | znly-706-508.sql: the combo check is a NOTICE with no ASSERT; add the missing test cases |
| ZNLY-730 | — | medium | reschedule_booking has no server-side In-Progress refusal (client only); a main person's own slice is lost on reschedule |
| ZNLY-731 | — | medium | Reschedule of a 2+ service visit from a room column drops the room (lines get room_id NULL; visit_reschedule gets date/start only) |
| ZNLY-736 | — | medium | samis-stage backend hung from about 23:20 to 23:50 NPT on 13 Dec (REST/auth timed out, gateway fine); cause unknown |
| ZNLY-741 | — | medium | Raw membership-wallet error "Insufficient wallet balance (have 30.00, need 90.00)" is shown to staff as-is |
| ZNLY-742 | — | medium | BoardUI branch (ZNLY-566): migration numbers 482 and 491 clash with stage |
| ZNLY-743 | — | medium | The Assistant panel is clipped and half-height at 390 px |
| ZNLY-744 | — | medium | Phones have no way to reach saved Assistant chats |
| ZNLY-749 | — | medium | Marketplace single online booking: apply the free-staff > unassigned rule to Any bookings |
| ZNLY-750 | — | medium | public_create_booking leaves an orphan customer when the insert is refused (it returns failure instead of raising) |
| ZNLY-752 | — | medium | CodeRabbit #628: 21 Minor findings (release 14 Dec) |
| ZNLY-756 | — | medium | Room-capacity trigger scans all bookings: no index on bookings(room_id) |
| ZNLY-415 | Sadin | low | Consent forms: sent with online booking or triggered by staff, stored on the customer |
| ZNLY-416 | Sadin | low | Reports more insightful (continues ZNLY-159) |
| ZNLY-417 | Sadin | low | AI chat assistant for social channels (Zennly business side), later round |
| ZNLY-467 | Sadin | low | Staging deploy re-runs migration-034-customers-merge-dryrun.sql on every deploy |
| ZNLY-629 | Sadin | low | Supabase platform maintenance on the new Mumbai prod, 15 Dec 20:00–21:00: no releases in that hour |
| ZNLY-660 | — | low | Discount guard rounding at the 50% boundary refuses a valid discount (100.01 → 50.01) |
| ZNLY-662 | — | low | restricted_update_waitlist_entry has no row lock, so a concurrent notes edit is lost |
| ZNLY-663 | — | low | lineCtxReads never unregisters its shared reads, so memory grows per tab |
| ZNLY-664 | — | low | Test hole: znly-639.sql J5 accepts COMBO_NOT_ALLOWED as a pass |
| ZNLY-665 | — | low | Announcement SOP + kit fixes: vw/vh in the capture JSON, staging tablet PNGs, "Pick a reason if asked" |
| ZNLY-672 | Sadin | low | A fixed NPR 100 discount over 3 services saves as 99.99 |
| ZNLY-676 | Sadin | low | The Discount panel is stale after switching per-service → whole booking (ON org, staff); checkout was correct |
| ZNLY-677 | Sadin | low | The ON checkout header says '1 SERVICES' |
| ZNLY-678 | Sadin | low | A failed panel read shows Total NPR 0 and an enabled Collect payment on the Discount/Payment tabs |
| ZNLY-681 | Sadin | low | The cancel dialog doesn't say the paid money will be refunded |
| ZNLY-682 | Sadin | low | anon still has the table-level SELECT grant on payment_refunds |
| ZNLY-693 | — | low | Checkout wording while re-reading: banner says "up to date" before it is, and "Could not read" stays up during Retry |
| ZNLY-727 | — | low | Rollback guard of 508 lists 510/511 only: make every rollback guard check by function source marker |
| ZNLY-728 | — | low | friendlyError maps "staff, manager, or admin role required" to "View-only account", so an unlinked or deactivated login is told it's view-only |
| ZNLY-732 | — | low | At 1440 px the refusal notice's × sits over the end of its first line |
| ZNLY-733 | — | low | The Reschedule move card shows "120 min" for a 150-min booking |
| ZNLY-734 | — | low | Reschedule mode: clicking a booking card opens it instead of placing the move, so a shared booking can't be moved to a slot under its own card |
| ZNLY-735 | — | low | The hover card says "Drag to reschedule" on shared bookings that can't be dragged in time |
| ZNLY-739 | — | low | Partial-payment receipt on a Confirmed booking says "NPR 0 still to pay" when money remains (amountDue is zero for Confirmed) |
| ZNLY-740 | — | low | The WhatsApp receipt text drops the unrecorded-tip warning that the on-screen receipt shows (checkoutReceipt ignores tipNote) |
| ZNLY-746 | — | low | "Today's floor" hour labels are squashed while the Assistant is open |
| ZNLY-747 | — | low | Dev hygiene: leftover test rows in the local database |
| ZNLY-451 | Sadin | none | Record verify_jwt=false for send-message in supabase/config.toml |
| ZNLY-501 | Sadin | none | Stack upgrade batch 1: security patches + Vite 5→7 (xlsx, react-router, dompurify, testing-library, Node 20.19) |

## Waiting on owner
| Ticket | Owner | Priority | What |
|---|---|---|---|
| ZNLY-394 | Sadin | urgent | DECIDE (owner): 26 past Fresha appointments still 'Booked' + 1 future overlap on 23 Nov |
| ZNLY-213 | — | high | DECIDE: enable the Supabase Auth "Custom Access Token" hook (auth_hook_block_login_off) on staging and production so "login off" is enforced on the server |
| ZNLY-214 | Sadin | high | DECIDE: confirm with the accountant how VAT treats tips and product sales on a Nepal tax invoice (before 19 Nov) |
| ZNLY-252 | Sadin | high | DECIDE: 747 old completed Nuad bookings with no payment (NPR 2,855,386.81, May-Nov) will appear as money to collect after release. Settle, cut off, or leave? |
| ZNLY-311 | Sadin | high | DECIDE: Design system sit-down: final mockups of every component and spacing (like Zone POS), so every screen is built from the same parts |
| ZNLY-340 | Sadin | high | DECIDE: which services are bookable online (Nuad Lazimpat offers all 196 incl. Products, VIP Room Charge, vouchers on the marketplace) |
| ZNLY-30 | — | medium | Decide on required_linear_history for main/stage |
| ZNLY-84 | Sadin | medium | DECIDE A-2: admin_viewer sees write actions on customer-detail (Anish's page) — hand to Anish or fix here? |
| ZNLY-85 | Sadin | medium | DECIDE V-4: staff voucher limits (100% discount, price edit, back-dating) — match booking limits? |
| ZNLY-89 | Sadin | medium | DECIDE V-9: Outreach win_back emails guests who are already booked — align with Customers At-risk rule? |
| ZNLY-125 | Sadin | medium | DECIDE: who pays bookings done before a PERMANENT transfer in the same month? |
| ZNLY-257 | — | medium | DECIDE: should Nuad refuse double-booking a staff member (enforce_staff_availability is false)? |
| ZNLY-524 | Sadin | medium | DECIDE: staging Supabase compute size (paid upgrade?) |
| ZNLY-525 | Sadin | medium | DECIDE: a 100% discount locks the booking as paid (migration 449, by design): keep? |
| ZNLY-625 | — | medium | DECIDE: a referral voucher worth more than the booking's due records its full value |
| ZNLY-25 | — | low | Decide on generic Package (bundle) booking system — may be superseded |
| ZNLY-86 | Sadin | low | DECIDE V-6: staff issuing vouchers get no member tier discount / wallet tender (RLS hides memberships) |
| ZNLY-87 | Sadin | low | DECIDE V-7: let admins edit existing membership tiers? (API supports it, UI doesn't) |
| ZNLY-88 | Sadin | low | DECIDE V-8: add a room active/deactivate switch? (toggleRoomActive exists, unused) |
| ZNLY-108 | Sadin | low | DECIDE: keep cancelled staff transfers in History (soft cancel)? |
| ZNLY-387 | Sadin | low | DECIDE: may a manager with an extra-branch grant RECORD refunds on that extra branch? |
| ZNLY-630 | Sadin | low | DECIDE: what happens to the old Seoul prod database (pmbvogiphelmpjdalmtv) after a clean week on Mumbai: downgrade or delete |
| ZNLY-430 | Sadin | none | DECIDE: do we want a real "refund a service" action (today only cancelling a paid booking records a full refund; partial refunds of services aren't possible) |
| ZNLY-535 | Sadin | none | DECIDE: Tip 'Received by' lists only login users, not therapists without a login. Should therapists be listed? |
| ZNLY-688 | — | none | DECIDE: turn on PostHog session replay for Zennly bookX, with all text and inputs masked? |

## Backlog
| Ticket | Owner | Priority | What |
|---|---|---|---|
| ZNLY-203 | Sadin | urgent | Client data still in public git history of book-spa: make the repo private and/or purge history |
| ZNLY-15 | — | high | Rotate/remove accounts exposed by deleted public/dev-info.html |
| ZNLY-18 | — | high | Supabase Auth URL config / allowlists for new domain (both projects) |
| ZNLY-82 | Sadin | high | UI-16: Release prep — regression pass, stage re-merge, PR to stage |
| ZNLY-196 | — | high | Port the Zone POS QC harness into the Zennly repo (critical-path screens, one shared test tenant), owned by the lead/QC session |
| ZNLY-256 | — | high | Waitlist insert blocked by RLS for org-level admins (branch_id NULL, no user_branches row) |
| ZNLY-270 | Sadin | high | Padding & Processing time is saved on the service but every booking ignores it (setting promises staff are freed; they aren't) |
| ZNLY-283 | Sadin | high | "View only" calendar access (own_view / all_view) is not enforced: those logins can still create, edit, start and collect |
| ZNLY-328 | Sadin | high | Prod data clean-up: ~1,000 "walk in N" bookings and placeholder phone numbers (97797000, 977123456, 9770000000000…) that merge hundreds of real people into fake profiles (Nuad) |
| ZNLY-335 | — | high | Marketplace: customer can cancel / reschedule their booking (after go-live) |
| ZNLY-336 | — | high | Marketplace: one availability rule: server-side slot RPC in bookX used by the marketplace drawer and the app (retire the marketplace's copied slot math) |
| ZNLY-357 | Sadin | high | Turn on enforce_staff_availability for prod orgs: demospa + khems after release, Nuad after hours/leave check and before its marketplace go-live; default true for new orgs |
| ZNLY-381 | Sadin | high | Dashboard Needs list silently caps at 3×1000 rows (open/unpaid/owed queries); replace with an RPC returning counts + top N |
| ZNLY-421 | Sadin | high | One customer message and one invoice/receipt per booking (not per service) |
| ZNLY-424 | Sadin | high | One invoice per booking (all its services), not one per service |
| ZNLY-428 | Sadin | high | Room-capacity pre-check for extra services in New/Edit booking (server checks it; the screen doesn't warn before Save) |
| ZNLY-475 | Sadin | high | Fast pickers step 2: vouchers/packages/memberships, filters, management lists, checkout products, calendar duplicate reads |
| ZNLY-479 | — | high | Money rules enforced in the database (payments never exceed price; bill payments add up exactly; product-sale payments never exceed the sale) |
| ZNLY-527 | Sadin | high | Booking panel layout is confusing: redesign |
| ZNLY-536 | Sadin | high | Manager/admin reads take 2–3 s on staging while staff takes 0.2 s for the same rows (RLS or wide due/history reads?) |
| ZNLY-573 | Sadin | high | API quality audit: secure, robust, efficient, fast (RPCs, edge functions, SPA table reads) |
| ZNLY-585 | Sadin | high | Combo lines can't be assigned staff after create: no screen writes booking_combo_items.therapist_id, and the Assign list / 'unassigned' count ignores open combo lines |
| ZNLY-587 | Sadin | high | Customers screen 270–390 ms and a single customer lookup (p_only_id) 200–280 ms on the largest tenant ×30, over the QS10 target |
| ZNLY-685 | — | high | Money stress pass 3: all money paths on staging after 668 parts 3–4 |
| ZNLY-759 | — | high | Lost referral-wallet / voucher payment replies show as "not recorded": possible double debit (these RPCs take no idempotency key) |
| ZNLY-763 | Sadin | high | Reviving a cancelled / No Show combo re-checks its step-2 person |
| ZNLY-16 | — | medium | RLS access harness (6 principals x 64 tables) — confirm merged |
| ZNLY-20 | — | medium | Legacy-domain redirect (zenly.zunkireelabs.com → app.zennly.io) + retire old domains |
| ZNLY-21 | — | medium | Auth email via Resend SMTP (no-reply@mail.zennly.io) + DKIM/SPF/DMARC + templates |
| ZNLY-23 | — | medium | Click-through the four newly flag-enabled prod pages (Products/Campaigns/Outreach/Platform Admin) |
| ZNLY-24 | — | medium | Admin corrections log page (UI) |
| ZNLY-27 | — | medium | Perf audit follow-ups: re-measure in Nepal business hours + find remaining hotspots |
| ZNLY-28 | — | medium | Idle-tab polling fan-out (useAutoRefresh x11, raw setIntervals, 4 Realtime channels) |
| ZNLY-90 | Sadin | medium | Follow-up (V19): views not security_invoker, SECURITY DEFINER p_*_id audit, anon_insert_bookings cleanup |
| ZNLY-96 | Sadin | medium | GitHub → Plane automation: move tickets on PR open/merge + CI check for ZNLY id in PR title |
| ZNLY-102 | — | medium | Availability "falls outside" list: cover the remaining paths (block drag, transfer extend/return, recurring blocks) |
| ZNLY-103 | — | medium | One shared modal overlay: every centred popup covers the whole screen (portal), no copy-pasted overlay CSS |
| ZNLY-104 | — | medium | Calendar: the address bar date doesn't follow day navigation (reload jumps back) |
| ZNLY-116 | Sadin | medium | Therapist History says "room" for branch transfers (locationLabel used as the branch word) |
| ZNLY-124 | Sadin | medium | Product-sales drill-down (fetchTherapistProductSales) ignores sales at other branches, so it won't match commission |
| ZNLY-127 | Sadin | medium | Calendar hides a visiting therapist whose transfer window starts later today |
| ZNLY-133 | — | medium | Weekly timesheet review and approval before payroll |
| ZNLY-137 | Sadin | medium | Fingerprint attendance machine integration (check-ins from a biometric device) |
| ZNLY-144 | — | medium | Discount management settings: per-role limits set by the business, enforced in the DB |
| ZNLY-146 | — | medium | Insight component + sparkle rule + audit (AI-ready insights) |
| ZNLY-148 | — | medium | Dashboard metrics look wrong: Unpaid "173% of recent bookings", utilization 0% while booked, Top performers NPR 0 with score 20 |
| ZNLY-151 | — | medium | Retire the old "New booking" full-page wizard (Bookings tab) in favour of the right-hand create-booking panel everywhere |
| ZNLY-152 | — | medium | Sidebar "Bookings" badge: count of bookings that need someone (late, unassigned, unconfirmed), like the Inbox badge |
| ZNLY-157 | Sadin | medium | Dashboard needs rule: count upcoming Pending bookings waiting >2h as "unconfirmed" |
| ZNLY-158 | Sadin | medium | Dashboard RPCs slow past 5 branches (get_dashboard 325 ms, insights 345 ms at 6) |
| ZNLY-160 | Sadin | medium | Customer source never recorded (bookings.referral_source 0/188, customers.client_source 0/90 locally) |
| ZNLY-161 | Sadin | medium | Working hours set for only 18 of 69 therapists (therapist_working_hours) |
| ZNLY-162 | Sadin | medium | Dashboard: branch revenue ignores refunds while the pulse total subtracts them (mig 368, was 334 before ZNLY-198 renumber) |
| ZNLY-163 | Sadin | medium | Money owed: "Remind" needs a payment-due message (no outreach trigger exists) |
| ZNLY-166 | Sadin | medium | v36-dashboard.sql fails with ROOM_AT_CAPACITY while the ZZToday Lazimpat seed is loaded (test not seed-proof) |
| ZNLY-167 | Sadin | medium | Dashboard "revenue" counts advance payments on not-yet-completed bookings; align with Reports "Sales (earned)" or relabel "Takings" |
| ZNLY-200 | — | medium | Fresh local DB bootstrap fails: rls.sql references therapist_working_hours before mig 275; bookings.client_request_id has no creating migration |
| ZNLY-211 | — | medium | Move access and money rules into the DB: terminal statuses (Cancelled / No Show), discount role limits, notifications search filter |
| ZNLY-240 | — | medium | Platform admin: create a new org from the UI, then manage its access and billing (onboard-tenant.sql has no 'beauty') |
| ZNLY-242 | — | medium | New org first run: dashboard with 0 locations misbehaves, and location open/close defaults (09–21) disagree with per-day hours |
| ZNLY-246 | — | medium | Insight: flag tiered services missing tier prices, and team members with no price tier |
| ZNLY-259 | — | medium | Harden PIN login: PINs are compared as plain text and have no server-side attempt limit |
| ZNLY-313 | Sadin | medium | Staff picker Best fit: prefer the customer's last staff member when free (follow-up from ZNLY-303) |
| ZNLY-314 | Sadin | medium | Staff picker: "Change the time" link when the wanted person is busy (follow-up from ZNLY-303) |
| ZNLY-315 | Sadin | medium | Own-bookings-only logins: Staff list can't show who is busy (RLS hides colleagues' bookings); needs a busy-times-only source |
| ZNLY-344 | — | medium | Marketplace customer history: match by phone too (customers saved without email don't see their bookX history, membership, vouchers) |
| ZNLY-356 | Sadin | medium | After release: write C6/C7/C8 from the drift allow-list as migrations (drop create_public_booking, service_categories policies, services.category nullability) |
| ZNLY-362 | Sadin | medium | Old domain zenly.zunkireelabs.com returns 404: DNS points to 169.58.62.143, not the prod VPS 94.136.189.213 (app.zennly.io) |
| ZNLY-363 | Sadin | medium | Live Nuad page: cover image blank (View all photos (5) works); Bhaisepati and Thamel location cards show a letter, not a photo |
| ZNLY-364 | Sadin | medium | Live Nuad page: booking card says 'Starting from Rs 150' while the cheapest listed service is Rs 2,400 (186 services) |
| ZNLY-373 | Sadin | medium | Guidance card: checkout & payments (split payments, amounts, payment modes, collect balance) |
| ZNLY-374 | Sadin | medium | Guidance card: discounts & approvals |
| ZNLY-375 | Sadin | medium | Guidance card: day close & reconciliation |
| ZNLY-376 | Sadin | medium | Guidance card: staff, schedule, attendance & transfers |
| ZNLY-377 | Sadin | medium | Guidance card: setup & settings (services, rooms, locations, hours, packages/memberships/vouchers/products) |
| ZNLY-378 | Sadin | medium | Guidance card: customers (profile, merge, contact info) |
| ZNLY-382 | Sadin | medium | Business health report errors for any period over 92 days (therapist_shifts_for_range) |
| ZNLY-384 | Sadin | medium | Calendar: add manual_blocks and staff_transfers to the realtime publication + light refresh |
| ZNLY-396 | Sadin | medium | Importer: batch the history-phase inserts (holds the bookings writer lock ~6 min on prod) |
| ZNLY-398 | Sadin | medium | Customers: lifecycle groups from the customer's whole visit history (incl. visits before Zennly); split "No visits yet" from "New" (all tenants) |
| ZNLY-399 | Sadin | medium | Business Profile on prod: uploading a logo fails with "Failed to upload logo." |
| ZNLY-420 | Sadin | medium | Count bookings, not services, everywhere (dashboard "Bookings today", Reports, Bookings list) |
| ZNLY-427 | Sadin | medium | New booking: combo/couple services still use the plain single layout when "Several services in one booking" is ON (no grey service card / extra rows) |
| ZNLY-434 | Sadin | medium | Money Owed report: earlier-balance lookup uses phone only (get_report_money_owed returns no customer_id) |
| ZNLY-459 | Sadin | medium | scripts/check-migrations.sh passes vacuously on renamed migration files |
| ZNLY-477 | — | medium | One date picker everywhere: move Voucher activity and Wallet usage from listKit RangeMenu (native date inputs) to Bookings/DateNavigator, then delete RangeMenu |
| ZNLY-481 | — | medium | Day close checks its own day: run the money agreement checks for that one branch-day and flag any mismatch to the admin |
| ZNLY-489 | — | medium | Stage moved to dev-app.zennly.io: update STAGING_DOMAIN variable and retire dev-zenly.zunkireelabs.com |
| ZNLY-493 | — | medium | Every booking write costs ~200 ms in the DB (20 triggers on UPDATE, 1 guarded): trace per trigger, then guard (needs Sadin's yes: money/immutability rules) |
| ZNLY-517 | Sadin | medium | DB timeout shows "Check your connection" (misleading wording) |
| ZNLY-518 | Sadin | medium | Payment tab "Paid so far -NPR" shows a stray minus |
| ZNLY-519 | Sadin | medium | Bill "Send to" errors for walk-ins, and its popover is clipped |
| ZNLY-520 | Sadin | medium | Checkout "Who got this tip?" dropdown is clipped |
| ZNLY-528 | Sadin | medium | Save payment and tip in one database step (both or neither) |
| ZNLY-529 | Sadin | medium | Calendar tick reads booking visit/group ids and branches (multi_service) outside get_calendar_screen: fold into the RPC |
| ZNLY-543 | Sadin | medium | Local Supabase drift: local DB missing migrations 398, 399, 426, 448, 453, 454 + payment_refunds.cash_amount; goldens compared on local can lie (found on ZNLY-515) |
| ZNLY-579 | Sadin | medium | Customer time step fetches the whole advance-booking window (90 days) up front: 250–310 ms on 41-staff branches with staff overlap allowed |
| ZNLY-584 | Sadin | medium | Online combo slots are offered without checking a second eligible staff member is free for concurrent steps: after ZNLY-582 the customer is refused (COMBO_STAFF_CLASH) at confirm instead of never seeing the slot |
| ZNLY-588 | Sadin | medium | 92 plpgsql functions without plan_cache_mode (14 read/report paths): measure generic vs custom on prod-size data, set force_custom_plan only where it gains |
| ZNLY-592 | Sadin | medium | Online booking review hero image is broken (alt text shows) |
| ZNLY-596 | Sadin | medium | Room capacity isn't re-checked when a combo's line times move (the line room trigger fires only on INSERT / UPDATE OF room_id), and a combo parent's own reschedule counts 1 place, not its number of concurrent lines |
| ZNLY-597 | Sadin | medium | Room capacity triggers are SECURITY INVOKER: the count runs under the writer's RLS, so a restricted staff or anon writer may not see other bookings in the room and can go over capacity |
| ZNLY-600 | Sadin | medium | Calendar screen 153–186 ms on prod after 575 (target ≤150) |
| ZNLY-601 | — | medium | PostHog dashboards for Zennly: "Zennly overview" + "Zennly speed" + 3 alerts; retire empty June template |
| ZNLY-604 | — | medium | PostHog identify() and setGroup() run only on fresh password sign-in: 85% of events have no salon, 14 of 16 users anonymous |
| ZNLY-609 | Sadin | medium | Combo line services are not checked against the combo's components (online and staff) |
| ZNLY-610 | Sadin | medium | A combo service with zero components saves a bare booking |
| ZNLY-620 | — | medium | Checkout line edit: show each team member's tier price in the staff picker |
| ZNLY-621 | — | medium | Customer bill: one discount line under each discounted service |
| ZNLY-623 | — | medium | discount_anomaly insight groups by booking creator, not by who gave the discount |
| ZNLY-632 | — | medium | Rollback-B insurance: Sadin saves OLD's publishable key and old DB password in the keychain (due Fri 11 Dec 22:00) |
| ZNLY-636 | — | medium | Review 3 overpaid Completed bookings found by the 615 overpay check (prod, 10 Dec) |
| ZNLY-641 | — | medium | In-app 'What's new' notes + guided tours for new features |
| ZNLY-648 | Sadin | medium | 642c: phase B: the 639 guard refuses client base_amount / service_price_snapshot (only after 48 h of zero corrections from the new bundle) |
| ZNLY-653 | — | medium | Public booking page reloads to a new version (before a booking is started) |
| ZNLY-654 | — | medium | DB move runbook: the old DB must refuse writes at cutover |
| ZNLY-686 | — | medium | Retry read-only RPCs (sent as POST) once on a network failure |
| ZNLY-690 | — | medium | Line price edit on a booking with no team member gives a confusing refusal |
| ZNLY-692 | — | medium | Cancelled booking's Payment tab: 'Total with the other unpaid bookings' still counts its own price |
| ZNLY-699 | — | medium | Calendar (touch): changing only the staff member can also move the time 5 minutes earlier |
| ZNLY-705 | Sadin | medium | Shared bookings (2+ staff): time move by drag/touch |
| ZNLY-714 | — | medium | New booking panel: Confirm step before Checkout; group booking order (time first, customer after) |
| ZNLY-758 | — | medium | Two online bookings sent at the same instant: one gets ROOMS_FULL although rooms are free |
| ZNLY-760 | — | medium | Rollback 511 must refuse while 515 is applied; add 515 to the 508/510 rollback dependent lists |
| ZNLY-761 | — | medium | An over-booked desk hour for one service blocks online "Any" bookings for other services |
| ZNLY-762 | — | medium | A single online "Any" booking is saved even when nobody is free for it |
| ZNLY-764 | Sadin | medium | 748 follow-ups: online booking settings save races, batch the 7 day reads, cross-branch busy in the named grid, lock for staffing changes |
| ZNLY-19 | — | low | Remaining "Zenly" strings (PlatformNav, docs, favicon, skill footer) |
| ZNLY-22 | — | low | Booking confirmation + day-before reminder emails; wire 2 stub "Send Email" buttons |
| ZNLY-29 | — | low | Supabase dashboard cleanup: Postgres ERROR logging off, name the original 25P02 trigger |
| ZNLY-31 | — | low | Staging migration-ledger anomalies |
| ZNLY-32 | — | low | Repo housekeeping: stale branches, temp_ss diagnostics, untracked migration/seed files |
| ZNLY-33 | — | low | PR #350 follow-up gaps (scroll-behavior, single-branch auto-select, back-arrow tap target) |
| ZNLY-35 | — | low | Manual verification debt: features shipped but never click-tested |
| ZNLY-36 | — | low | sbal provider-profile: content (About/amenities/logo/hero) + live click-through |
| ZNLY-37 | — | low | Phase 9 Platform Governance — establish implementation status |
| ZNLY-38 | — | low | Centralize customer/staff data — Phase 2 (staff to org level, gated) |
| ZNLY-39 | — | low | PostHog — adoption status (docs/feature/posthog-evaluation.md) |
| ZNLY-91 | Sadin | low | Follow-up (V25/V26): products — gift vouchers paying for products, receptionist commission, product discounts, payroll vs booking_therapists, save_product SKU wipe |
| ZNLY-92 | Sadin | low | Follow-up (V20–V24): % coupons at checkout, package dues collection, tier pill, khems-cleaning voucher types off |
| ZNLY-93 | Sadin | low | Follow-up: small UI backlog (MiniMonthCalendar min/max, dead DailyClosingPanel, bounded customer lookup, a11y, legacy BookingsList) |
| ZNLY-99 | — | low | UI-20: Follow-ups from the #413 merge (calendar visible-hours chip, W/M shortcuts, remove unused ServiceFormPanel) |
| ZNLY-105 | — | low | Calendar: shading under a booking (block, break) is invisible |
| ZNLY-106 | — | low | Therapist photo shows on the profile but not in the Therapists list or the peek panel (initials instead) |
| ZNLY-107 | — | low | Break chip: one clear, consistent design for breaks (roster cell, calendar label, profile) |
| ZNLY-109 | Sadin | low | Calendar header tooltip mixes 24h and 12h ("Shift started 09:00" next to "12:00pm") |
| ZNLY-110 | Sadin | low | Calendar shading labels cut mid-time ("At Sanepa 12:00pm…", "Lunch 1:00pm–2:0…"): wrap instead of truncate |
| ZNLY-111 | Sadin | low | Calendar grid has no right gutter: last column runs flush to the window edge |
| ZNLY-115 | Sadin | low | Therapist working hours editor doesn't check hours against the branch's opening hours |
| ZNLY-117 | Sadin | low | Transfer banner repeats the time: "At Sanepa until 3:30pm, back at Lazimpat 3:30pm" |
| ZNLY-122 | Sadin | low | Therapists list never refreshes itself: transfer and "Today" states go stale until reload |
| ZNLY-126 | Sadin | low | Overtime pay for hours worked outside the usual shift (only if customers ask) |
| ZNLY-128 | Sadin | low | Therapist profile menu shows "Back to therapist list" twice |
| ZNLY-129 | Sadin | low | Profile timeline uses the late return record instead of the planned transfer end |
| ZNLY-131 | — | low | Self check-in for staff: shared kiosk screen with a PIN |
| ZNLY-132 | — | low | Location check on check-in (must be at the branch) |
| ZNLY-138 | — | low | Per-person "expect a check-in" override (e.g. therapists on fingerprint, reception not) |
| ZNLY-139 | — | low | Real dog-bark recording for the "Woof!" notification sound (licence-clean) |
| ZNLY-141 | — | low | Notify staff when a guest cancels/reschedules online (blocked: needs guest-facing self-service) |
| ZNLY-145 | — | low | Inbox "Needs action" filter (Pending online bookings + open attendance gaps) |
| ZNLY-164 | Sadin | low | Explain local owed drop: Lazimpat 12,550 / 6 bookings (29 Oct) → 9,750 / 5 (30 Oct) |
| ZNLY-165 | Sadin | low | Local DB: 5 leftover "ZZDemo" therapists (created 26 Oct) with bookings; clean up or add to a cleanup script |
| ZNLY-177 | Sadin | low | getReportRange('month') ignores the date passed in (uses the real clock), so its vitest fails outside October |
| ZNLY-181 | — | low | Attendance calendar exists twice (/attendance-calendar page + Reports › Attendance › Calendar), read-only, Absent shown red |
| ZNLY-193 | — | low | Show daily hours utilization per therapist |
| ZNLY-201 | — | low | scripts/check-migrations.sh fails on macOS bash 3.2 (uses mapfile) |
| ZNLY-202 | — | low | Evaluate Meta Astryx design system (React 19 upgrade, one-screen pilot, go/no-go) |
| ZNLY-229 | — | low | Booking link panel opens over a blank page: keep the page you came from visible behind it |
| ZNLY-247 | — | low | Staff row menu offers "Transfer to branch…" when the business has only one location (the picker then says "No results found") |
| ZNLY-254 | Sadin | low | Insight: flag a paid amount that doesn't match the price after discount (voucher NTL327 paid 8,400 for a 20%-off 6,720 voucher) |
| ZNLY-264 | Sadin | low | Evaluate Astryx design system (Meta, beta): React 18 to 19 upgrade + StyleX vs our Tailwind stack. After go-live |
| ZNLY-316 | — | low | Tech debt: AssignFlow's useDayContext duplicates the new useDayAvailability hook; use one |
| ZNLY-321 | Sadin | low | Idea: "Booked last time" in the service list for a returning customer (where the customer is known before the service) |
| ZNLY-359 | — | low | Migration 034 (customers-merge dry-run report) never self-records, so migrate-apply.sh re-runs it on every deploy (staging and the coming prod release) |
| ZNLY-361 | — | low | Edit booking: 'The new date/time conflicts with an existing booking' doesn't say what conflicts (staff, room or same client) |
| ZNLY-379 | Sadin | low | Booking panel Staff tab: Room dropdown uses RoomPickRow |
| ZNLY-388 | Sadin | low | scripts/migrate-status.sh fails on macOS bash 3.2 (mapfile: command not found) |
| ZNLY-397 | Sadin | low | Industries table has a literal "&amp;" in "Beauty &amp; Aesthetics" and "Spa &amp; Wellness" (shows in onboard readiness text) |
| ZNLY-422 | Sadin | low | Booking panel: fold Staff into the service rows and Discount into Payment (4 tabs -> 2) |
| ZNLY-429 | Sadin | low | Inbox "New online booking" alert keys on booking_group_id only: several services in one online booking (visit_id) would give one alert per service |
| ZNLY-431 | Sadin | low | Bookings list: offer Reschedule in the booking's More menu (today only the calendar does) |
| ZNLY-432 | Sadin | low | Inbox notifications ignore the 12h/24h clock setting (text is fixed when the notification is created) |
| ZNLY-433 | Sadin | low | Whole-booking reschedule gives the new services booking numbers in reverse time order |
| ZNLY-446 | Sadin | low | Billing settings: live preview of the full bill (not just the header) |
| ZNLY-456 | Sadin | low | Repeating blocks stop after 500 occurrences (daily block older than ~500 days no longer blocks the person) |
| ZNLY-521 | Sadin | low | Browser tab title always says "Branch Manager Dashboard" |
| ZNLY-522 | Sadin | low | Old SQL tests 232/234/256/282/402/407/410/482 use stale ids |
| ZNLY-532 | Sadin | low | Customer search with a name + digit word ('Qc 2A 3') lists unrelated customers |
| ZNLY-533 | Sadin | low | 'Discard unsaved changes?' asked on close after save + payment with nothing edited |
| ZNLY-534 | Sadin | low | Blocked booking create (staff not set up) still creates the customer, with no booking |
| ZNLY-541 | Sadin | low | Calendar drag preview box drawn taller than the booking's length (35 min booking shows ~85 min box; label and dialog right) |
| ZNLY-542 | Sadin | low | 390 px booking panel: 'Completed — Settled' box cramped, title wraps beside Correct-as-admin chip |
| ZNLY-577 | Sadin | low | Retire the old get_dashboard if get_dashboard_screen supersedes it; get_sales_day 48 k buffers/call; customer_directory_page edge p95 3.1 s |
| ZNLY-581 | Sadin | low | Delete dead page src/pages/booking-management-portal (not routed: /booking-management-portal renders CustomerOrgFinder) |
| ZNLY-589 | — | low | Prod auth: site_url is http://localhost:3000 and redirect allow-list is empty |
| ZNLY-593 | Sadin | low | Cancel reason is free text in Check Booking but a dropdown in the booking panel (same job, two controls: QS12) |
| ZNLY-594 | Sadin | low | ?view=staff shows a blank page instead of falling back to the default view |
| ZNLY-595 | Sadin | low | Team-made 'New booking' bell item uses the globe (online) icon |
| ZNLY-614 | Sadin | low | Note for staff: 9 odd customer phones to fix by hand in the UI when those customers come in |
| ZNLY-628 | — | low | Login page briefly shows "We're having trouble reaching the server" on a slow first mobile load |
| ZNLY-631 | — | low | ZNLY-548 runbook fix: re-enable cron on OLD with cron.alter_job, not update cron.job (Rollback A) |
| ZNLY-634 | — | low | Remove .env.old-20261210 on Sagarmatha after a clean week (about 17 Dec) |
| ZNLY-635 | — | low | rollback.yml "Verify Health" shows red whenever maintenance mode is on |
| ZNLY-643 | — | low | Nuad Thai: 951 approved discounts over 50%: find out what they really are |
| ZNLY-645 | — | low | scripts/qc-4c.sh is broken on stage: it references moved test files |
| ZNLY-650 | — | low | One price formula everywhere: move _visit_insert_row, visit_update, reschedule_booking, edit_checkout_line, service_prices_for_staff and the 382 reprice triggers onto price_for_booking |
| ZNLY-683 | — | low | Dashboard calls get_dashboard_insights twice on some loads |
| ZNLY-698 | Sadin | low | View-only admin: Attendance screen logs "not allowed for this branch" errors |
| ZNLY-700 | — | low | Calendar (touch): a time block can be moved and saved while a booking move is still waiting for Confirm |
| ZNLY-713 | Sadin | low | Dev tooling: saved agent-browser profiles bookx-nuad-admin and bookx-437-staff have stale local passwords |
| ZNLY-419 | — | none | Review 66 Nuad booking groups before visit_id backfill |
| ZNLY-438 | — | none | Meta Business verification for Zennly as WhatsApp tech provider (owner/Zennly setup) |
| ZNLY-439 | — | none | Register each business's WhatsApp number on the WhatsApp Cloud API (coexistence with the WhatsApp Business app) |
| ZNLY-440 | — | none | Get the "bill_ready" WhatsApp message template approved by Meta |
| ZNLY-442 | — | none | Auto-send the bill after full payment (Outreach rework) |
| ZNLY-443 | — | none | WhatsApp as a channel in Outreach rules (general) |
| ZNLY-448 | Sadin | none | All payments page: list of every payment transaction |
| ZNLY-449 | Sadin | none | Block hidden areas' data on the server (Roles & access + Reports PIN) |
| ZNLY-468 | Sadin | none | Platform admin: improve the /platform/dashboard admin area (scope to be defined with the owner) |
| ZNLY-473 | Sadin | none | payments_safe and the other *_safe views still call caller_own_booking_ids() per row; apply the 450 own_bookings_v pattern |
| ZNLY-500 | — | none | Customer accounts: let one login hold a profile in more than one org |
| ZNLY-502 | Sadin | none | Stack upgrade batch 2: Tailwind 4 (codemod, @theme tokens), before ZNLY-495's screen builds |
| ZNLY-503 | Sadin | none | Stack upgrade batch 3: React 19 (replace react-helmet, check recharts 2.15 vs 3) |
| ZNLY-504 | Sadin | none | Stack upgrade batch 4: BoardUI components, one screen per release (react-aria-components per component) |
| ZNLY-506 | Sadin | none | 552 of 12,067 prod bookings have length ≠ service_duration_snapshot |
| ZNLY-507 | Sadin | none | Reports from a daily rollup table: Business health + Staff performance ≤ 500 ms DB (ZNLY-412 steps E/F) |
| ZNLY-509 | Sadin | none | Perf: one bootstrap request on app load (get_app_bootstrap) |
| ZNLY-510 | Sadin | none | Bug: admin_viewer sees empty staff pay |
| ZNLY-511 | Sadin | none | Perf: Customers directory ≤ 200 ms (tune the CTE chain) |
| ZNLY-563 | — | none | Security audit: 70 SECURITY DEFINER functions callable by anon/PUBLIC, and owner-rights *_safe views |
| ZNLY-656 | — | none | nuadthainepal.com Services page still calls old Seoul DB: menu broken since 13:31 NPT 11 Dec; point the site at Mumbai and redeploy |
| ZNLY-687 | — | none | PostHog "Zennly product usage" dashboard: active users, feature use, salon health, retention; set as primary |
| ZNLY-689 | — | none | PostHog tracking plan for bookX: $pageview on route change + events for features that send nothing today |
| ZNLY-718 | — | none | Later: self-serve for small businesses (owner sign-up, customer import, help pages) |
| ZNLY-737 | — | none | samis-stage backend hung for about 30 minutes on 13 Dec (REST, auth and rpc calls timed out) |
