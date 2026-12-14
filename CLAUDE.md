# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**Project**: Zenly — Multi-tenant Booking Web App
**Type**: React 18 + Vite SPA with Supabase backend
**Tech Stack**: React 18, Vite 7 (`vite.config.mjs`), Tailwind CSS 4 (`@tailwindcss/vite`), Supabase (Postgres, Auth, RLS, Realtime), Lucide Icons
**Key Libraries**: date-fns (date handling), Recharts (charts), @dnd-kit (drag-and-drop), in-house calendar (@dnd-kit-based day/4-day grid), posthog-js (analytics — prod only)

---

## Automatic Skill Routing

**IMPORTANT: This project uses orchestrated development.**

### Default: Route Development Tasks to PM

When the user gives ANY development request, **automatically invoke `/project-pm`**.

#### Trigger Patterns (auto-invoke PM):

- "Build/Create/Implement/Add X"
- "Fix/Update/Change/Refactor X"
- Feature requests or bug fixes
- "Wire up X", "Connect X to Supabase"

#### Exceptions (do NOT auto-invoke):

- Questions: "How does X work?"
- Reading: "Show me X"
- Documentation tasks
- Direct skill invocation (`/skill-name`)
- Session logging (`/session-log`)

---

## Available Skills

| Skill | Domain | When to Use |
|-------|--------|-------------|
| `/project-pm` | **Orchestrator** | All development tasks (routes to specialists) |
| `/creative-director` | **UI/UX Design** | Visual hierarchy, spacing, branding, UX flow, style guide |
| `/react-frontend` | **Frontend** | React components, pages, styling, forms, routing |
| `/api-service` | **API Layer** | Supabase service modules, queries, real-time |
| `/supabase-db` | **Database** | Schema, migrations, RLS, triggers, functions |
| `/booking-domain` | **Business Logic** | Booking workflow, financial rules, scheduling (auto-only) |
| `/deploy-check` | **DevOps** | Pre-deploy build + security validation |
| `/review-code` | **Quality** | Code review and pattern compliance |
| `/session-log` | **Docs** | Session progress logging |
| `/skill-architect` | **Meta** | Create/optimize skills, audit coverage |

---

## Commands

```bash
# Development (runs on port 4028)
npm start

# Build (outputs to build/)
npm run build

# Preview production build
npm run serve

# Deployment: Docker multi-stage build (node:22-alpine → nginx:alpine)
docker build --build-arg VITE_SUPABASE_URL=... --build-arg VITE_SUPABASE_ANON_KEY=... --build-arg BUILD_MODE=staging -t bookspa .
```

**`npm test` (vitest) runs the test suite** — a small but growing set of unit tests for pure logic modules (`src/services/*.test.js`). **No linter is configured.** Use `npm run build` as the primary validation gate for anything not covered by a unit test.

**Feature flags (`VITE_ENABLE_*`) live in `.env.staging` / `.env.production` — never in the Dockerfile or a workflow's `build-args`.** Vite loads the matching file automatically via `--mode staging`/`--mode production` (the Dockerfile's `BUILD_MODE` build-arg controls this; defaults to `production`). This replaced an earlier pattern (an `ARG`/build-arg pair per flag, duplicated across `Dockerfile` and both `deploy*.yml` workflows) after it silently shipped two features dark on staging in a row — a flag added to one file but not the other fails silently rather than erroring, since Docker just drops an undeclared build-arg. To add a new flag: add one line to `.env.staging` (and later, once verified, move it into `.env.production` to promote) — nothing else to touch. Real secrets (Supabase URL/key, PostHog) still go through GitHub Environment secrets → Docker build-args, since those can't be committed. `VERSION_IMPORTANT` is the one deliberate exception: a per-release GitHub environment variable (set it to `1` before the merge, delete it after), not a feature flag, so it is never committed "on".

---

## Environment Variables

Two Supabase projects exist — **staging** (default for local dev) and **production**:

| Env | Supabase Project | Domain |
|-----|-----------------|--------|
| Staging | `snzcckzfmpboeqkktmwy` | `dev-app.zennly.io` / `dev-zenly.zunkireelabs.com` |
| Production | `ampkexqlefnjujvczldb` (Mumbai, since 10 Dec 2026). Seoul `pmbvogiphelmpjdalmtv` is retired: DB read-only and API off since 11 Dec 2026 (ZNLY-652), final dump restore-tested; not a rollback target; delete decision in ZNLY-630. | `app.zennly.io` |

Production moved from Seoul to Mumbai (`ampkexqlefnjujvczldb`) on 10 Dec 2026 22:21 NPT. Code rollback = an older Mumbai-built image (`rollback.yml`); migrations stay.

**These are two completely separate databases — they share no data.** Git branch → database:

| Git branch(es) | Supabase database |
|----------------|-------------------|
| `feature/*`, `stage` | Staging (`snzcckzfmpboeqkktmwy`) |
| `main` (production) | Production: `ampkexqlefnjujvczldb` (Mumbai, since 10 Dec 2026). Seoul `pmbvogiphelmpjdalmtv` is retired: DB read-only and API off since 11 Dec 2026 (ZNLY-652), final dump restore-tested; not a rollback target; delete decision in ZNLY-630. |

Deploys ship **frontend code only** — they do **NOT** copy rows between the two databases.
Any data created in staging (branches/outlets, rooms, staff, services, logins, exclusions,
etc.) must be **re-created directly in the production database** via SQL or the Supabase
dashboard. Merging `stage → main` will never make staging data appear in production.

**DB promotion process:** see `supabase/PROMOTION.md` for the migration + credential promotion
runbook and `scripts/migrate-status.sh` for the "what's pending?" check.

> [!IMPORTANT]
> **Schema migrations are applied automatically by CI** (`.github/workflows/deploy.yml`'s
> `migrate` job runs `scripts/migrate-apply.sh prod` against the production DB, gated behind the
> `production-db` GitHub Environment's required reviewer) — this no longer needs a manual
> dashboard-paste step for `supabase/migration-NNN-*.sql` files. Every new migration must still
> self-record into `public.schema_migrations` (enforced in CI by
> `scripts/check-migrations.sh` — see `supabase/PROMOTION.md`). What's still **not** automated,
> and still needs a manual handoff when you promote code that depends on it:
> 1. **Credential/seed SQL** (`supabase/seed-prod-*.sql` and similar) — these are data, not
>    tracked migrations, and stay a manual dashboard/MCP step per `supabase/PROMOTION.md`.
> 2. **Anything not expressed as a `supabase/migration-NNN-*.sql` file** — if a DB change was
>    applied ad hoc (dashboard, one-off script) instead of as a proper migration file, CI has
>    nothing to apply. Always land schema changes as a migration file, never as an ad hoc edit.
>
> When either applies, **tell the user explicitly** and provide a ready-to-paste, idempotent,
> portable (resolve by name/email, not UUID) SQL script per `supabase/PROMOTION.md`. Don't
> consider the promotion complete until it's handed off (and ideally verified).
>
> **Past incident (2026-06-13):** Migrations 038–041 shipped to `main` with the frontend but were
> never run on prod (this was back when the whole process was manual). The Transfer Report page
> surfaced this as a runtime `Could not find the table 'public.staff_transfers' in the schema
> cache` error. The old hand-maintained `PROMOTION.md` pending-check manifest was also stale
> (ended at `027`) so it falsely reported prod as up to date. This is exactly the failure class
> the CI migration automation now closes — `migrate-status.sh` reads the live ledger instead of a
> manifest, so it can't go stale the same way.

```bash
cp .env.example .env            # defaults to staging
cp .env.example .env.staging    # preserved staging template
# To switch: cp .env.production .env && restart dev server
```

Only `anon` keys belong in env files. **NEVER** put a `service_role` key in any `.env` file — it bypasses RLS. Service keys stay server-side in Edge Functions only.

---

## Project Structure

```
book-spa/
├── src/
│   ├── components/         # Shared components (ErrorBoundary, ProtectedRoute, ScrollToTop)
│   │   └── ui/             # Reusable UI: Button, Input, Select, CustomSelect, FilterBar,
│   │                       #   Modal components, StaffSidebar, CustomerHeader, StatusLegend
│   ├── contexts/           # AuthContext → OrgContext → BranchContext → AIAssistantContext
│   ├── hooks/              # useIndustry, usePersistentNotifications (Realtime feed)
│   ├── lib/                # supabase.js (client singleton), analytics.js (PostHog wrapper)
│   ├── pages/              # Route pages (see Routing Map below)
│   ├── services/           # API service layer (see Service Layer below)
│   ├── styles/             # Tailwind CSS entry
│   └── utils/              # periodPresets.js (date-range presets for reports)
├── supabase/               # Migrations and seed data
│   └── functions/          # Edge functions (pin-login, send-message, marketplace-*)
├── scripts/                # onboard-tenant.sql (tenant bootstrap) + migrate-*.sh, check-migrations.sh (CI migration automation)
├── .claude/skills/         # Claude Code skills
├── Dockerfile              # Multi-stage Docker build (node → nginx), built by CI and pushed to GHCR
├── docker-compose.yml      # Production compose — pulls ghcr.io/zunkireelabs/book-spa:prod
├── docker-compose.dev.yml  # Staging deploy compose — pulls ghcr.io/zunkireelabs/book-spa:stage
├── jsconfig.json           # Absolute imports: baseUrl "./src"
└── CLAUDE.md
```

**Absolute imports**: `jsconfig.json` sets `baseUrl: "./src"`, so import as `import X from 'components/X'` (no `./src/` prefix).

---

## Architecture

### Context Provider Hierarchy

```
<AuthProvider>          ← Supabase auth state, login/logout
  <OrgProvider>         ← Organization/tenant data
    <BranchProvider>    ← Active branch selection
      <AIAssistantProvider>  ← AI assistant state
        <Routes />      ← BrowserRouter + route definitions
          <TenantProvider>  ← Wraps customer-facing routes (/:orgSlug/book)
```

### Routing Map

All staff/customer routes are org-scoped: `/:orgSlug/login`, `/:orgSlug/dashboard`, etc. Source of truth is `src/Routes.jsx` — keep this table in sync.

| Path | Component | Access |
|------|-----------|--------|
| `/` | LegacyDashboardRedirect → own `/:orgSlug/dashboard`, or `/login` when signed out | Public |
| `/login` | OrgFinder | Public (org slug entry page) |
| `/:orgSlug/login` | StaffLoginAuthentication | Public |
| `/:orgSlug/dashboard` | UnifiedDashboard (role-dispatched view) | staff, manager, admin |
| `/:orgSlug/attendance-calendar` | AttendanceCalendarPage | manager, admin |
| `/:orgSlug/bookings/:bookingId` | BookingDetailsAssignmentModal | staff, manager, admin |
| `/:orgSlug/bill/:token` | PublicBill (the customer's bill link: one bill by its token, no login, noindex) | Public |
| `/:orgSlug/book` | CustomerBookingFlow (via TenantProvider) | Public |
| `/:orgSlug/manage` | Redirects to `/:orgSlug/book` (self-service booking search moved to staff-only "Check Booking") | Public |
| `/:orgSlug` | CustomerBookingFlow (shortcut) | Public |

**Important:** there is no separate `/staff-dashboard` / `/manager-dashboard` — both roles land on `/:orgSlug/dashboard` and `UnifiedDashboard` renders the right view.

Legacy paths (`/branch-staff-dashboard`, `/branch-manager-dashboard`, `/booking-details/:bookingId`) auto-redirect to their org-scoped equivalents for the logged-in user's own org. Protected routes use `<ProtectedRoute allowedRoles={[...]}>`.

`/customer-booking-flow` and `/booking-management-portal` predate multi-tenancy and have no logged-in user to infer an org from — they render `CustomerOrgFinder` (`src/pages/customer-org-finder`), a customer-facing "which spa?" picker that resolves a typed org name to a slug and sends the customer to `/:orgSlug/book`. (Previously hardcoded to redirect straight to `nuad-thai-spa` — fixed once a second production tenant went live.)

### Data Flow

```
UI Component → services/api.js → supabase client → Supabase DB
                                                      ↓
UI Component ← transformBooking() ← raw DB response ←┘
```

- **Mutations**: API functions in `services/api.js` validate via state machine before writing
- **Reads**: Query results pass through `transformBooking()` to normalize field names (snake_case DB → camelCase UI)
- **Refresh**: After any mutation, call `loadData()` to re-fetch from Supabase
- **Picker lists** (services, customers, recent customers, staff eligibility, service-picker extras) come from the shared store `src/lib/pickerData.js` (`usePickerList(kind, branchId)`): preloaded in idle time after login / branch switch (`PickerPreload`), memory only, refreshed after a write seen by `dedupeFetch` (`writeBus`). A picker never fetches its own list on open (ZNLY-474). An rpc / edge-function write only marks the lists stale (they refresh on the next picker mount); exact table writes refresh at once. `READ_RPC` there is an optimisation only. A customer search that misses the list also asks the server once (other devices' new customers).

---

## Service Layer Patterns

**All Supabase mutations and queries live in a single `src/services/api.js` (~6k lines).**
`bookingTransformers.js` (snake/camel case + status normalization) and `serviceEnrichment.js`
(static service display metadata) are the only sibling modules. Don't split `api.js` into per-domain
files without an explicit refactor request — the monolith is intentional for now, and the existing
state-machine + discount validation helpers depend on shared module-scope constants.

### State Machine (`services/api.js`)

```
Pending → Confirmed → In-Progress → Completed (terminal)
  ↓          ↓
Cancelled  Cancelled / No Show (terminal)
```

- `VALID_TRANSITIONS` object enforces allowed status changes
- `TERMINAL_STATUSES`: Completed, Cancelled, No Show — immutable once reached
- `validateBookingMutation()` — checks lock + terminal status before any write
- `validateStatusTransition()` — checks state machine before status change

### Discount Limits (by role)

| Role | Max Discount |
|------|-------------|
| staff | **50% direct-apply — TEMPORARY, raised from 15% on 2026-08-31.** No manager approval step while this is in effect; the request-to-approver path is unreachable since direct-apply now equals the hard ceiling. Revert by lowering `DISCOUNT_LIMITS.staff` back to `0.15` in `src/services/discountLimits.js` (moved out of `api.js` in ZNLY-365 so the guidance text reads the same numbers). |
| manager | 100% |
| admin | 100% |

Hard ceiling: staff requests capped at **50%**; manager/admin direct-apply capped at
**100%** (enforced by `DISCOUNT_LIMITS` in `services/discountLimits.js` + `STAFF_REQUEST_CEILING` in `api.js` and
`BookingActionModal.jsx`).

### PIN Login Flow

PIN login uses a server-side Edge Function (`pin-login`) to avoid exposing the service role key:
```
Frontend → POST /functions/v1/pin-login (email, pin, org_slug)
         ← { email_otp } → supabase.auth.verifyOtp() → session
```

> **Note:** the Edge Function source (`pin-login`, `send-message`, `marketplace-*`) lives in
> `supabase/functions/`. Deploy to the staging and production projects separately:
> `supabase functions deploy <name> --project-ref <ref>`.

### Service Enrichment (`services/serviceEnrichment.js`)

- Static UI data (images, benefits, categories) keyed by service name
- Used to enrich DB service records with display metadata for the customer booking flow

### Transformers (`services/bookingTransformers.js`)

- `toDbStatus(uiStatus)` — maps lowercase UI status → Title-Case DB status (e.g., `'in-progress'` → `'In-Progress'`)
- `transformBooking(dbBooking)` — normalizes DB record to UI shape: `booking_number` → `id`, DB `id` → `bookingId`, financial fields to Numbers
- `formatNPR(amount)` — formats as `NPR 1,234` (Indian/Nepali locale)

**Critical**: Always use `booking.bookingId` (UUID) for API calls, never `booking.id` (display number).

### Analytics (`lib/analytics.js`)

Thin PostHog wrapper — every export (`init / identify / reset / capture / setGroup / isFeatureEnabled`) no-ops if `VITE_POSTHOG_KEY` is unset. **Staging is intentionally silent** — the `VITE_POSTHOG_KEY`/`VITE_POSTHOG_HOST` GitHub Environment secrets are only set on `production`, not `staging`. The prod image is built by CI (`deploy.yml`'s `build-push` job) with those secrets as Docker `build-args`, pushed to GHCR, and the VPS only pulls — it is not built on the server anymore.

- `autocapture: false`, `capture_pageview: false` — explicit captures only
- `session_recording.maskAllInputs: true` + `[data-ph-mask]` selector for PII (email, phone, special-requests inputs in the customer flow)
- `respect_dnt: true`
- `phc_` project keys are publishable (same posture as Supabase `anon` keys) and safe to hold as GitHub Actions secrets/build-args

---

## Design System Tokens (`@theme` in src/styles/tailwind.css)

Tokens live in the `@theme` block (Tailwind 4, no tailwind.config.js); z-index tokens are `--z-index-*` there. The same file keeps v3-compat rules on purpose (hover on touch, v3 space-x/y gaps, fixed line-heights, th/td padding): removing them moved 6 screens by about 10px. CSS budget 32,000 B gz (ZNLY-502).

### Colors
| Token | Value | Usage |
|-------|-------|-------|
| `primary` | `#2D5A27` | Deep forest green — brand primary |
| `secondary` | `#8B4513` | Warm earth brown |
| `accent` | `#DAA520` | Refined gold |
| `background` | `#FAFAF9` | Page background |
| `surface` | `#FFFFFF` | Card/panel background |
| `border` | `#E1E3E5` | Default borders |
| `success` | `#10B981` | Emerald (distinct from primary) |
| `warning` | `#D97706` | Warm amber |
| `error` | `#DC2626` | Clear red |

### Typography
| Family | Font | Usage |
|--------|------|-------|
| `font-heading` | Inter | Headings |
| `font-body` | Inter | Body text |
| `font-accent` | Playfair Display | Decorative/luxury feel |
| `font-data` | JetBrains Mono | Numbers, tables, monospace |

### Z-Index (semantic tokens — never use raw values)
| Token | Value | Usage |
|-------|-------|-------|
| `z-app-banner` | 40 | Top version/notice strip: sits under the header and sidebar, which overlap its bottom 12px (ZNLY-462) |
| `z-app-banner-edge` | 45 | The app card's single upward shadow over the strip (ZNLY-462) |
| `z-sticky-filter` | 50 | Sticky filter bars |
| `z-header` | 100 | Main header |
| `z-sidebar` | 200 | Navigation sidebars |
| `z-dropdown` | 300 | Dropdown menus |
| `z-toast` | 1150 | Toast notifications (above panels, sheets and modals; position with `.toast-bottom` / `.toast-top`) |
| `z-modal` | 1000 | Modal dialogs |
| `z-modal-overlay` | 1100 | Modal backdrop |
| `z-popover` | 1125 | Portalled dropdown lists opened from inside a panel or modal (above z-modal-overlay, below z-toast) |
| `z-notification` | 1200 | Top-level notifications |

### Shadows & Radii
- `shadow-spa-resting` / `shadow-spa-elevated` / `shadow-spa-modal`
- `rounded-spa` (8px) / `rounded-spa-lg` (12px)

---

## Quality Standards

1. `npm run build` must pass without errors
2. Use `booking.bookingId` (UUID) for API calls, not `booking.id`
3. Use `toDbStatus()` helper for status transformations
4. Z-index must use semantic tokens (header/sidebar/modal etc), never raw values
5. Financial fields: base_amount, discount_amount, final_amount
6. After mutations, call `loadData()` to refresh from Supabase
7. Parent components pass `therapists[]` prop to children
8. **Dropdowns must use the app's design-system component, never a native `<select>`.** Every dropdown/select (including inline typeahead/combobox fields) must render through the shared `CustomSelect` (`src/components/ui/CustomSelect.jsx`) so it matches the system UI across browsers and OSes. A raw `<select>` falls back to the OS-native control (different fonts, chrome, and behavior on macOS/Windows/mobile) and is **not allowed**.
9. **House components only — never a new table, list, card or picker system.** List/report pages use `Area/listKit.jsx`: `ListPageShell` (title + area tabs), `SearchBox`, `RangeMenu`, `SortMenu`, `FilterChip`/`ClearableChip`, `ExportButton` + `csvDownload`, `thClass` + `useStickyBlock` tables (copy `Vouchers/VoucherActivityPanel.jsx`), `StatusPill`, `EmptyBlock`, `ErrorBlock`; count/filter cards = `LifecycleStrip`; day picker = `Bookings/DateNavigator`; phone = bottom sheet + `ScrollRow`. Money with paise = `formatNPR`. A mockup is drawn by hand: build it from these parts. If no part covers something, ask the lead before making a new one.
10. **Speed is a must-have on every screen (owner rule, not polish).** Targets: DB call ≤ 200–300 ms on the largest tenant's data (show `EXPLAIN ANALYZE`), screen ready ≤ 1 s, cached revisit ≤ 300 ms, INP ≤ 200 ms. How: one RPC per screen returning rows + totals together (no N+1, no per-row fetch); filter/sort/page/totals in SQL, never loop a big result in the browser; index only where a plan shows it; reuse `lib/sharedRead.js` / `lib/dedupeFetch.js` / `lib/pickerData.js` (pickers never fetch on open); keep old data on screen while reloading (skeleton only on first load); prefetch the obvious next view in idle time; debounce search, last request wins; lazy-load pages; register the view in `lib/rum.js` `screenForView` + `ScreenReadyProbe`. Report timings before and after.
11. **A UI is checked open, not closed.** Before calling a screen done, open every menu, dropdown, chip, picker, bottom sheet, tooltip and expander on it, at 1440 px and 390 px, and screenshot each one open (agent-browser). Nothing may be clipped, cut off, overflow the edge or hide behind the sidebar/header. A shared component used in a new position (left instead of right edge, bottom of a panel) is a new case: check it there.
12. **One toolbar for every list.** Any list or report page uses the Bookings toolbar (`BookingsViewPanel.jsx`) as its reference: `DateNavigator` · search with "/" · `FilterChip`s · Sort on the right. It is sticky under the tabs, and on phone the chips and Sort sit in one `ScrollRow`. Same control for the same job everywhere (one date picker, one filter chip, one sort). If a list needs something Bookings doesn't have, extend the shared component with an optional prop. Never use a second component.
13. **Colours and buttons follow `docs/DESIGN-SYSTEM.md`.** Semantic tokens only (no hex, no raw palette classes), `components/ui/Button` only, one `primary` per view, destructive = `danger` behind a `ConfirmDialog`. Read it before writing any UI.

---

## Constraints

- Cash-based reconciliation only (WHERE payment_status = 'paid')
- Nepal timezone for all datetime operations
- Supabase RLS required for all tables
- Payment records are immutable (RESTRICT on UPDATE/DELETE)
- Discount enum: none/pending/approved (rejection resets to none)

---

## Deployment & CI/CD

| Workflow | Trigger | Target |
|----------|---------|--------|
| `ci.yml` | PR checks | Lint + build validation |
| `deploy-staging.yml` | Push to `stage` | `dev-app.zennly.io` / `dev-zenly.zunkireelabs.com` |
| `deploy.yml` | Push to `main` | `app.zennly.io` (production) |
| `rollback.yml` | Manual | Rollback production |

Deploy process: CI builds the Docker image and pushes it to GHCR
(`ghcr.io/zunkireelabs/book-spa:stage`/`:prod`, plus an immutable `-<sha>` tag used by
`rollback.yml`) → any pending `supabase/migration-NNN-*.sql` files are applied via
`scripts/migrate-apply.sh` (prod gated behind the `production-db` environment's required
reviewer) → SSH → `docker compose pull` → `docker compose up -d` → health check (2 min timeout).
The VPS no longer builds the image itself.

---

## Git Workflow & Branching Strategy

**CRITICAL: Follow this branching strategy strictly.**

```
feature/* ──► stage ──► main
              │          │
           (testing)  (production)
```

### Rules
1. **Feature branches** → merge to `stage` ONLY (never directly to `main`)
2. **PRs** → always target `stage` branch, not `main`
3. **After testing on stage** → merge `stage` to `main` for production
4. **NEVER** merge feature branches directly to `main`

### PR Commands
```bash
# Create PR targeting stage (CORRECT)
gh pr create --base stage --title "..." --body "..."

# WRONG - never do this for feature branches
gh pr create --base main ...
```

---

## Git Attribution

**IMPORTANT**: For all git operations (commits, PRs, etc.):
- **DO NOT** use "Generated with Claude Code" or any Claude branding
- **DO** attribute to the GitHub account: `@sthasadin`
- PR footers should end with: `Created by @sthasadin`
- Commit co-author line: `Co-Authored-By: sthasadin <sthasadin@users.noreply.github.com>`

---

## Workflow Orchestration

### 1. Plan Node Default
- Enter plan mode for ANY non-trivial task (3+ steps or architectural decisions)
- If something goes sideways, STOP and re-plan immediately - don't keep pushing
- Use plan mode for verification steps, not just building
- Write detailed specs upfront to reduce ambiguity

### 2. Subagent Strategy
- Use subagents liberally to keep main context window clean
- Offload research, exploration, and parallel analysis to subagents
- For complex problems, throw more compute at it via subagents
- One tack per subagent for focused execution

### 3. Self-Improvement Loop
- After ANY correction from the user: update `tasks/lessons.md` with the pattern
- Write rules for yourself that prevent the same mistake
- Ruthlessly iterate on these lessons until mistake rate drops
- Review lessons at session start for relevant project

### 4. Verification Before Done
- Never mark a task complete without proving it works
- Diff behavior between main and your changes when relevant
- Ask yourself: "Would a staff engineer approve this?"
- Run tests, check logs, demonstrate correctness

### 5. Demand Elegance (Balanced)
- For non-trivial changes: pause and ask "is there a more elegant way?"
- If a fix feels hacky: "Knowing everything I know now, implement the elegant solution"
- Skip this for simple, obvious fixes - don't over-engineer
- Challenge your own work before presenting it

### 6. Autonomous Bug Fixing
- When given a bug report: just fix it. Don't ask for hand-holding
- Point at logs, errors, failing tests - then resolve them
- Zero context switching required from the user
- Go fix failing CI tests without being told how

## Task Management — Plane is the single source of truth

All development work is tracked in **Plane** (project **Zennly WebApp**, key `ZNLY`,
workspace `zunkireelabs`), via the `plane` MCP server. `tasks/todo.md` is retired — do not
plan or track there. If the `plane` tools are missing, run `/mcp` → plane → authenticate.

- Project id: `f544ce12-5085-4868-82cf-b4c94d520c7c` (use with `mcp__plane__*` tools)
- No work without a ticket. Search Plane first (`workitem search`); create one if none exists.
- Ticket id goes in the branch name and PR title: `feature/ZNLY-123-short-name`, `ZNLY-123: ...`
- Move the ticket as the work moves:
  `Backlog → Todo → In Progress → In Review (PR open) → On Stage (merged to stage) → Done (live on main)`
- Done means live on `main`, not merged to `stage`.
- Anything you can't verify gets the `needs-verification` label — never state it as fact.
- **Which path:** one quick question or one write → Plane MCP. A known, repeated job (tracker sync) →
  `~/Projects/zunkireelabs-org/tools/plane/plane-tracker.py` (one shell call, ~90% fewer tokens). A big
  job needing judgement → a separate fresh session, summary back. Ids come from `plane.md`, never re-list.
  One-time machine setup: `INSTALL.md`.
- Full rules: `.claude/skills/project-pm/SKILL.md` ("Plane workflow").

**HARD RULE — every developer, every session (human or Claude), no exceptions:**
1. **Your work is in Plane before you start it.** Every bug fix, feature, migration, data fix, hotfix,
   investigation or follow-up has a ZNLY ticket with an assignee. Untracked work is not allowed, however small.
2. **One ticket per piece of work — no duplicates.** Search Plane before creating. If someone else's ticket
   already covers it, comment on that ticket or link a child; never open a second one.
3. **`tasks/TRACKER.md` is the one to-do file in this repo**, for the whole team. It is **generated from Plane**
   by `/project-pm sync`. **Never hand-edit it, and never push its content back into Plane**, so a stale local
   copy can never override the board. A git conflict in it → take either side and re-run sync.
   **Use `/project-pm` for all of this:** "status", "what's mine?", "start ZNLY-n", "sync".
4. **No other to-do lists.** Not in `todo.md`, handoffs, briefs, PR descriptions or session logs. A to-do
   found anywhere else moves to Plane and the tracker.
5. **Claim your migration number in Plane** (in the ticket description) after checking `supabase/` on `stage`
   and open PRs. Two PRs must never use the same number (PR #413 vs this repo's UI branch collided on 282–293).
6. **Keep the state honest** as the work moves (see the states above). A PR without a ZNLY id in its title
   doesn't get merged.

**Still local:** `tasks/lessons.md` (capture lessons after corrections) and
`docs/session-logs/` (narrative logs; link the ZNLY ids they cover).

## Core Principles

- **Simplicity First**: Make every change as simple as possible. Impact minimal code.
- **No Laziness**: Find root causes. No temporary fixes. Senior developer standards.
- **Minimal Impact**: Changes should only touch what's necessary. Avoid introducing bugs.

---

## Documentation

- `docs/session-logs/` — Daily session logs
- `docs/session-log.md` — Legacy comprehensive session log
- `docs/claude-project-template/` — Reusable project template

## REA (Reverse Engineer Anything)

REA is available as the `rea` MCP server plus the `reverse-engineer-anything` skill (user-level, installed 2026-10-25).

- **Use it** to understand how a feature works in a shipped product we don't have source for: a website, Electron/JS app, HAR capture, or APK. Ask for evidence, then build our own implementation.
- **Don't use it** for this repo's own code. Read the source directly.
- Only examine software we own or are authorized to examine. Learn the pattern; don't copy proprietary code or assets.
- Native binaries need Hopper/Ghidra/IDA, which are not installed. If a tool reports `needs_configuration`, say so rather than guessing.
