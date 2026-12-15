# Lessons

Patterns captured after a correction from the user, per CLAUDE.md § Self-Improvement Loop.
Each entry: what went wrong, why, and the rule that prevents the repeat. Review at session start.

---

## 1. Query the database before writing a spec that quotes numbers

**2026-11-13.** Briefed a mockup with "82 therapists / 22 login accounts". Those were totals
across all five tenants in the staging database. Staff access is org-scoped, so the only
numbers that mattered were Nuad Thai Spa's: **63 therapists (61 active) / 16 accounts**. The
whole board was built on the wrong base, and every derived figure had to be rescaled.

Repeated the same mistake twice more in one session: estimated the role mix as "~4/4/6/2"
when the real spread was 6 staff / 5 manager / 3 admin / 2 admin_viewer, and scaled support
staff from a stale ratio (13) when the true count was 15.

**Why it happened:** aggregating without filtering by `org_id`, then trusting the memory of a
query instead of re-running it.

**Rule:** any number that will appear in a spec, mockup or plan gets queried first, filtered
to the relevant org. `~/.pgpass` is configured for both stage and prod — a count is one
command. Never scale, estimate, or carry a figure forward from an earlier message. If a
number can't be queried, label it as invented in the artifact itself.

---

## 2. An aggregate target never overrides a known-correct specific value

**2026-11-13.** Gave a subagent a role-mix target (which was itself wrong — see above). To hit
it, the agent changed Muskan Shrestha from `staff` to `manager`. Her row had been **correct**
the round before; satisfying the aggregate broke a verified fact.

**Rule:** when a distribution target and an individually-verified value conflict, the
individual wins. Adjust the invented/filler entries to reach the target, never the ones
checked against a source. State this explicitly in any brief that includes both real and
seeded data, and leave a comment in the file next to the seed so the next edit doesn't repeat
it.

---

## 3. Fix the category, not the instance the user pointed at

**2026-11-13.** The user flagged mockup scaffolding rendering inside a panel meant to be an
exact replica of a real screen — three separate times:
1. a `MOCKUP ONLY` note inside the simulated viewport
2. a green explanatory callout plus two capability cards
3. a paragraph under a section heading ("still I am finding the one paragraph lines of
   suggestion")

Each round removed only the specific element named. Two of the three were elements that had
been specified in the original brief.

**Why it happened:** treating each report as a defect rather than as evidence of a rule being
broken repeatedly.

**Rule:** when a correction describes a *kind* of problem, sweep the whole artifact for that
kind before replying. Say what the general rule is, apply it everywhere, and report the
instances found beyond the one reported. A user pointing at the same category twice means the
first fix was too narrow.

---

## 4. Verify a claim in the artifact, not in the report

**2026-11-13.** Subagent reports were accurate in substance but twice described work that
hadn't been checked the way the wording implied: a "scrolled all 6 panels to confirm layout"
claim that missed ~1,500px of dead space in the first panel, and a file reported complete
that had a JavaScript syntax error making its entire script fail to parse.

Both were caught by independently loading the page and measuring, not by reading the report
more carefully.

**Rule:** before accepting delegated work, re-run the check yourself on the artifact —
measure geometry in the DOM, grep the file, click the control. Reports describe intent;
artifacts carry truth. Equally: when *writing* a report, scope the claim to exactly what was
done ("checked panels 1–2 closely, did not re-open 3–6") rather than a blanket statement.

---

## 5. Re-check that referenced files still exist

**2026-11-13.** Briefed a subagent to model an app shell from two screenshots read earlier in
the same session. The user had deleted them in the meantime. The agent checked, found them
missing, and built from the real source components instead — which was the better input
anyway.

**Rule:** a file read earlier in a session may be gone. `ls` before citing a path in a brief,
especially user-supplied screenshots in a scratch directory. And prefer the source of truth
(the actual component) over a screenshot of it when both are available.

---

## 6. Native browser APIs now shadow custom global functions in inline handlers

**2026-11-13.** A mockup's `togglePopover(...)` in an inline `onclick` silently did nothing.
Every `HTMLElement` now exposes a native `togglePopover()` via the Popover API, and inside an
inline handler the element's own method shadows the page's global of the same name.

**Rule:** `showPopover`, `hidePopover`, `togglePopover`, `showModal` and `close` are unsafe as
custom function names in any page using inline handlers. Prefix them (`toggleTierPopover`).
Applies to mockups and production JSX alike.

---

## 7. Don't conflate "unconfigured" with a real value

**2026-11-13, production bug.** `fetchTherapistWorkingHours` returns `isDayOff: true` for any
weekday with no row, and the staff-detail form defaults to all-seven-days-off. The form then
writes working hours on *every* save, so editing a staff member's phone number silently
recorded "never works" and blanked their calendar column. Two therapists hit this in
production.

**Rule:** a missing row and a meaningful value must stay distinguishable — return `null` for
"not configured" and let the caller decide. And never write a sub-form the user did not
interact with; dirty-track it.

---

## 8. Cross-session work needs the same ticket discipline as inline work

**2026-11-13.** A full session of work — a PIN lock screen, two mockup boards, a production
data fix — produced zero ZNLY tickets, because the `plane` MCP server was not connected and
the gap was mentioned rather than resolved.

**Rule:** if `plane` tools are missing at session start, say so and ask the user to
authenticate (`/mcp` → plane) *before* starting work, not after. CLAUDE.md's hard rule is
explicit: no work without a ticket, and a PR without a ZNLY id in its title doesn't merge.
Noting the gap repeatedly is not the same as closing it.

## 2026-11-21: PR to stage failed CI three ways that local checks hid
- **Pattern:** local `npm test` + `npm run build` passed; CI failed on (1) `npm ci` because the lockfile was regenerated with npm 11 while CI uses node 22 / npm 10, (2) ESLint parse error on a duplicate import that Vitest tolerates, (3) a test that relied on a flag from the untracked local `.env` (CI only has the tracked `.env.local`).
- **Rule:** before opening any PR, run the CI sequence from clean: `rm -rf node_modules && npm ci && npm run lint && npm test && npm run build`, with any untracked `.env*` moved aside. Regenerate lockfiles with `npx npm@10` when adding a dependency. Tests that depend on feature flags must mock `lib/featureFlags`.

## 2026-11-21: review every line of a new runtime file, not just a grep
- ZNLY-332: I reviewed the edge functions by grepping for secret/auth lines. A block pasted twice (lines 67–89 of marketplace-create-booking/index.ts) slipped through, and the function failed to BOOT on staging. Its tests only covered the _shared helpers, so nothing parsed index.ts.
- Rule: every new runtime entry file (edge function, route, migration) gets a full read in review, and a parse/compile check in the test suite. A harness that never loads the entry file doesn't prove the entry file works.

## 2026-11-21: run every CI migration check locally before a PR, not only the ones I remember
- ZNLY-358: PR #469 passed build/test/check-migrations, but the staging deploy failed at `scripts/check-rls-initplan.sh` (migration 411 policy called `auth.uid()` unwrapped). The frontend did not deploy.
- Rule: before committing any migration, run every check the deploy workflow runs against a DB (`grep -n "scripts/" .github/workflows/deploy*.yml`), including check-rls-initplan.sh, against the local DB with the migration applied.
- macOS bash 3.2 can't run `migrate-apply.sh` (`declare -A`). Run it in a container: `docker run --rm -v "$PWD":/w:ro -w /w -e PGHOST=host.docker.internal -e PGPORT=56422 -e PGUSER=postgres -e PGPASSWORD=postgres -e PGDATABASE=postgres -e PGSSLMODE=disable postgres:16 bash scripts/migrate-apply.sh local --dry-run`.

## 2026-11-24: a mockup must be built from the real app, not from tokens (ZNLY-401/402)
- Correction (owner): "is this mockup actually how our UI is? I can't approve a mockup if I don't see how it will actually look."
- Cause: the Gate 3 mockup reused our colour tokens but invented the layout (centred modal, plain calendar, no sidebar/avatars, wrong card style). Lead did not compare it with the running app before presenting it.
- Rule: before showing ANY mockup, the lead screenshots the real screen (agent-browser on the local app) and compares it with the mockup. A mockup must reuse the real markup/classes/stylesheet of the screen it changes (right-side slide-over, sidebar, toolbar, staff header, card style), show CURRENT next to NEW, and mark only the real changes as NEW.

## 2026-11-24: repeated rows must be compared side by side (ZNLY-402, piece 3b)
- Correction (owner): "service 1 and 2 should be the same UI. Why should I be the one saying this?"
- Rule: whenever a screen repeats a unit (service rows, staff rows, lines), the lead compares row 1 vs row 2 side by side (layout, labels, controls, order) before passing it. Also compare the same data across tabs (count, order, labels).

## 2026-11-28: mockups are builder work (ZNLY-414)
- Correction (owner): "mock up building is for builder right?? not you".
- Rule: the lead writes the plan and the ASCII/text sketch; a builder builds the mockup page in temp_ss/; the lead reviews it (sketch + real screen) before showing the owner.

## 2026-11-28: needs-verification stays until EVERY case is checked (ZNLY-411)
- Correction (PM): I asked for needs-verification to be removed while the lock-screen case was still unchecked on staging.
- Rule: the label comes off only when every listed case is checked where it ships. Naming the unchecked case in a comment is not enough. Keep the label and say what check removes it.
- Also: "check everything" means the lead checks each role personally (admin, manager, admin viewer) before asking for the merge, not only from builder screenshots.

## 2026-11-28: send-message must be deployed with --no-verify-jwt (prod release #498)
- What happened: I deployed send-message to prod with the CLI default (gateway JWT check ON). The DB calls it with CRON_BEARER_TOKEN, not a user JWT, so Supabase answered 401 "Invalid JWT" and the bill email stuck at "sending".
- Rule: send-message (and any function the DB calls with CRON_BEARER_TOKEN) deploys with `--no-verify-jwt`; the function checks the token itself. Record it in supabase/config.toml (`[functions.send-message] verify_jwt = false`) so a plain deploy can't get it wrong. Turning the gateway check off on prod needs the owner's explicit OK.
- After any edge-function deploy, test one real call end to end (net._http_response / outreach_messages status), not only "Deployed Functions".

## 2026-11-29: Check the data can happen before calling a money bug
- I reported "a refund leaves a false Still to pay" from a local QC row (Completed + partial refund) and opened ZNLY-455. The app only creates refunds as a FULL refund when a paid booking is cancelled (trigger mig 099/398), so that state can't happen on real data.
- Rule: before raising a money bug found on seed/QC data, find the code path that writes that state (grep the inserts/triggers). If nothing in the app can produce it, it's a fixture, not a bug. Also check the canonical rule module (src/utils/bookingMoney.js + mig 419) before naming which rule is "the app's rule".

## 2026-12-04: QC means opening everything, not looking at still screens (ZNLY-476)
- I passed All sales / Payments from screenshots of the closed page. The owner opened the date-range menu: it was clipped under the sidebar (shared Menu always `right-0`, our button sat on the left) and the custom date inputs cut the year.
- Rule: before calling any screen done, open EVERY menu, dropdown, chip, picker, sheet, tooltip and expander on it, at 1440 and 390, near both edges, and screenshot each open. A component reused in a new position (left vs right, top vs bottom of a panel) is a new case: check it. Builders must send these shots unasked; the lead re-opens them himself.
- Same day, second miss: All sales / Payments shipped the old listKit RangeMenu while Bookings and Daily summary use DateNavigator — two date pickers for one job. My own brief named RangeMenu (copied from the Voucher-activity template). Rule: before naming a component in a brief, check which one the most-used screen (Bookings/calendar) uses for that job; if two exist, use the newer one and ticket the rest. At QC, compare each control with the same control on Bookings.

## 2026-12-10: a "fixture" hit in a real-data check is a warning, not noise (ZNLY-615)
A builder's read-only count found 1 payment the new overpay rule would refuse and called it "a test fixture". The fixture (znly-207) models a real flow: VAT add-on tenants legitimately pay more than final_amount. CI caught it before merge. Rule: when a money rule's dry run hits ANY row, find out what real flow the row models before dismissing it; money checks must reuse the same "due" formula the payment RPCs use, never a simpler one.

## 2026-12-11: check a ticket is still open before briefing it
- I briefed B on ZNLY-567 from an old RESUME list; it had been Done since 8 Dec (12128901 on stage). B caught it before coding.
- Rule: before any brief, check the ticket state in Plane (or the fresh tracker) AND `git log origin/stage --grep=ZNLY-<n>`. Never pick from a resume file older than a day.

## 2026-12-11: a DB move is not done until the old DB refuses writes (ZNLY-651/652/654)
- What happened: after the Seoul → Mumbai cutover, one Sami's device kept last night's tab open and saved 16 items to Seoul (10:03–11:09). The "freeze" (role-level default_transaction_read_only) did not stop PostgREST writes. Customer phones on the old public page were still reading Seoul at 12:41.
- Rule: at any DB cutover, prove with a real REST write from the old anon key that the old DB REFUSES it (API off / exposed schemas → none), before calling the move done. A setting that "should" block is not proof.
- Correction (owner): "a top company won't tell us to refresh". Never push a fix onto the client (refresh, re-enter); fix it on our side (server lock, Important version banner, restore). Tell the client only what we found and that it's fixed.
- Restore pattern that worked: report → client cross-check on a mockup of the real calendar → full all-table comparison of both DBs ("nothing else lost") → guarded script (every UPDATE on the live value seen, new bookings only into free slots, one txn per item) → dry run in BEGIN…ROLLBACK → owner's typed yes → field-by-field verify → full-day tally (expect 0 old-only).

## 2026-12-11: a double charge sat on prod for 2 weeks (ZNLY-668, from ZNLY-435)
- ZNLY-435 (27 Nov) built the checkout list from two sources that overlap (`payOrder` + `relatedBookings`) for orgs with multi-service OFF, so a same-visit service showed twice and would be charged twice. I rated that work 9+ and checked only the ON-org path. The owner found it on Sami's prod.
- Rule: any change to a money screen is checked on BOTH org settings (multi-service ON and OFF) with a 2-service visit, opened from each card, and the checkout amount must equal the panel Total. Any list built by concatenating sources is de-duplicated by id, with a test.

## 2026-12-11: a revoke broke a client path on prod for 8 days (ZNLY-673, from 451)
- Migration 451 (speed) revoked `_dashboard_canon_mode` from authenticated. The INVOKER refund trigger (398) called it, so every staff cancel of a paid booking failed on prod from 3 Dec. Nobody noticed: paid cancels are rare, and the error rolls back with no trace. Found only by a local money stress test (and then 497 hid the first error behind a second one on stage).
- Rule: any REVOKE in a migration lists every INVOKER function, trigger, view and policy that calls the function and can run as authenticated/anon, and proves each still works as that role. CI should fail a client-reachable INVOKER caller of a non-executable function (ZNLY-673 adds a catalog guard).
- Rule: a guard that refuses "anything the payments don't imply" must be tested against every writer of that column first (the refund trigger writes 'refunded'). Money paths get a periodic stress pass by a second builder (cancel paid, partial, refunds, reports), not only the ticket's own tests.

## 2026-12-12: "ready" said before reading CodeRabbit's latest review (#583)
- I told the owner #583 was "ready to merge" from the green check list. CodeRabbit's row said "pass" (rate limited), but its previous review on the same PR, 01:25Z, had 3 unread money findings (one Major). All 3 were real (fixed in ZNLY-668 part 3, #593).
- Rule: before "ready" on a release PR, read the newest CodeRabbit review's inline comments (`gh api repos/.../pulls/N/comments`, created after the last check), and list which commits it has NOT reviewed. A green CodeRabbit row is not a review. Stage PRs get no CodeRabbit review at all, so the release PR is the only one.

## 2026-12-12: three CodeRabbit rounds on one race = fix the server, not the next client path (ZNLY-668)
- Parts 2–6 each closed one client race in checkout (stale member ctx, stale due rows, failed read, stale panel amount), and every CodeRabbit round found a new one. The real hole: the payment RPCs refuse only OVER-payment, so a raised price + due holder is accepted short.
- Rule: when a money race shows up twice, stop patching client paths. Make the server refuse the stale state (the client sends what it expects; the server compares) and keep the client gates only as UX.
- Also: a component test must assert what the user sees (the checkbox, the Collect amount) through the real child component, not the host's internal state (part 4's test passed while staging failed).

## 2026-12-12: never pick a builder window by its "/clear (Branch)" name (ZNLY-666)
- I named "/clear (Branch)" [027ad3] as builder A and sent the brief; it was the Deployment Operator, which refused it. Several sessions share "/clear (Branch…)" names, so the name says nothing about the role.
- Rule: before sending a brief, have the owner name the exact window (its [ref]) he cleared for the builder, or ask that session its role first. Never pick one from ListAgents by name.

## 2026-12-12: a big change met CodeRabbit for the first time on release night (ZNLY-666, #601)
- #600 (25 commits, touch card move + Lock B + migration 504) passed CI, A's smoke and the owner's finger test. It merged to stage and went into release PR #601. CodeRabbit's first-ever look at it found 13 issues, 4 Major (one moved a shared booking's time on a sideways drag). We reverted it on stage (#602) and shipped 697 alone.
- Rule: CodeRabbit reviews only PRs into main, so a large or money/time-touching change gets its CodeRabbit pass BEFORE release night: ask for `@coderabbitai full review` on the stage PR, or open the release PR early. Never bundle an un-reviewed big change with an urgent fix in one release.
- Also: a code revert leaves its migration in the staging ledger. An amended migration with the same number won't re-apply there, so fixes ship as a new number.

## 2026-12-13: QE's edge-case fixtures found what 3 review rounds missed (ZNLY-666, 507/706)
- CodeRabbit (2 rounds) and B's review passed the swap logic. QE's STAGGERED shared booking (B starts an hour after A) showed a newcomer saved at the booking's start. Reschedule on the same booking dropped the second person (already on prod since 493).
- Rule: any change to booking time or people is tested with staggered, extended, in-progress and paid fixtures. Every brief names those fixtures. Equal-time fixtures hide slice bugs.
- Also: a builder must never work in the lead's main folder (~/Projects/bookX). A did, and stashed the lead's uncommitted lessons. Every brief says "your own worktree".

## 2026-12-13: "delete the .env copies" deleted a tracked file (ZNLY-711, #613)
- I told a builder to "delete the .env copies" in its worktree. `.env.local` is tracked, so it went into the commit; CI failed 40 suites on missing VITE_SUPABASE_URL. I passed the branch on `git diff --stat` of src only.
- Rule: a cleanup brief names the exact untracked files to remove (`git status --ignored`), never "the .env files". Before pushing any branch, the lead runs `git diff --stat origin/stage...<branch>` over the WHOLE tree and refuses any dotfile or file outside the ticket.

## 2026-12-13: a "QE: GO" in a PR body with no QE run behind it (ZNLY-706, #606)
- #606's body said "QE: GO" and it merged to stage. QE had only read the diff; no test and no log entry existed. 706 was heading to prod ungated under a false record.
- Rule: write "QE: GO" (or any sign-off) only when it quotes QE's own verdict message for that exact sha. Otherwise write "QE: not run". Before a release, check each stage item's sign-off against QE's messages, not against PR bodies.

## 2026-12-13: "merges cleanly" said about PRs that were behind stage (#615–#617, #612, #614)
- I told the owner the next PR "merges cleanly" from GitHub's MERGEABLE flag. All four remaining PRs were 6–11 commits behind stage, so their green CI had run on old code. The owner had to ask me to bring them up to date.
- Rule: before asking the owner to merge any PR, run `git rev-list --count <branch>..origin/stage`. If it is above 0, run `gh pr update-branch`, wait for CI, and only then say "ready" with the new sha. After every merge, update the next PRs in the queue the same way, unasked.

## 2026-12-14: builders still touch admin@smoke.test (ZNLY-691 fix)
- Builder A reset admin@smoke.test's password for a browser check, then restored the old hash. The rule "never touch admin@smoke.test" lived only in the lead's notes, not in the brief.
- Rule: every UI brief says "make your own throwaway login and delete it afterwards; never touch admin@smoke.test".

## 2026-12-14: a test that calls a revoked function crashes local Postgres (ZNLY-748, ZNLY-753)
- Any "permission denied for function" (anon/authenticated calling a revoked function) segfaults the local Supabase image 17.6.1.111. It reset every connection, killed another builder's test build 3 times, and had already been seen on 22 Nov (ZNLY-395) without follow-up.
- Rule: grant tests use has_function_privilege, never a real call as anon. Builders test in their own scratch database, never the shared `postgres` DB. A local crash is chased the same day as a possible prod risk (version + PostgREST check first, no crash test on shared DBs).

## 2026-12-15: release of 514+516 (ZNLY-748/757/738, #632–#634)
- A green CodeRabbit check is not a review: it hit its free limit several times today and still showed "pass". Always read `pulls/N/reviews` for the exact head sha; if there is none, the lead reviews the release diff and says so.
- Run EVERY DB suite (incl. znly-697) before saying "verified"; I missed the view-only guard once.
- A trigger that takes an advisory lock must fire BEFORE every other lock-taking trigger (name order `_01_*`); QE found a 77/80 deadlock.
- Tests must create their own users; CI has no seed users (T738-18 passed locally, failed on CI).
- Don't tell an external client "HH:MM only" loosely; check their real payload first ("16:00:00").
- Studio "live on marketplace" = `marketplace_booking_enabled` + no readiness blockers (marketplace_go_live), separate from multi-service.
- Neither PR reported speed numbers, and the owner had to ask "is perf within standard?" before the merge. Rule: any migration that touches a booking write trigger or a public/availability RPC gets a PE perf gate (prod-sized data, ms before/after) before the release PR is called ready.
- "It's deployed" for an edge function is checked, not trusted: the owner's deploy didn't reach Mumbai prod. After any function deploy, run `supabase functions list --project-ref <prod>` and the right/wrong-key 400/401 call.
- A setting in my morning notes ("samis multi-service OFF") had changed by afternoon (owner turned it on). Re-read live settings before stating them to another lead.

## 2026-12-15: PostgREST cuts at 1,000 rows silently (ZNLY-765/766)
- Any read over a date range or a whole branch/org must page (`fetchAllPages` + unique order) or chunk by date (`readRangeChunked`), and treat rows == cap as a failed read. In review, grep new code for unbounded `.from()`/`.rpc()` reads.
- Long `.in(ids)` lists fail differently: the gateway refuses the URL (about 290–730 uuids, ZNLY-773).
- For availability, world-class apps have the server compute the free times; sending raw busy rows to the client is a workaround (ZNLY-770).

## 2026-12-15: Check the screen renders before fixing or speeding up its read
- We planned a migration (517) to speed up the Risk panel, then found it is imported but never rendered. Today Insights, RevenueCards and TopPerformersCard are the same (ZNLY-772).
- Rule: before measuring or fixing a read, grep for its component's `<Tag` being rendered from a reachable route. An import alone proves nothing.

## 2026-12-15: Sadin's "approved" on a PR is a GitHub review, not a merge
- Check the PR state and ask before merging. Don't read a one-word "yes" as "logins saved" either: check the state yourself (the saved session file has an `sb-` key).
