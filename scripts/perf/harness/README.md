# Zennly interaction harness (ZNLY-495)

One command times every listed interaction: click → data landed, click → "ready" element visible, Supabase requests fired, and INP proxy
(the longest event-timing entry of the interaction). Built once by Principal Engineer, 2026-12-05. It has no dependencies beyond `agent-browser` and node.

## Run

```bash
# 1. a production build of the commit under test, served on the role's port (scratch copy, never the lead's tree)
git -C ~/Projects/bookX archive <sha> | tar -x -C <scratch>/b/<sha> && cd <scratch>/b/<sha> && npm ci && npx vite build
cp <env with VITE_SUPABASE_URL=http://127.0.0.1:56421> .env.production.local   # before the build
npx vite preview --port 4511 --strictPort &          # admin profile origin (bookx-pe-4511)
# 2. run
npm run perf --                       # all roles, 1440 + 390, 3 runs, medians
npm run perf -- --runs 1 --roles admin --widths 1440 --only booking_panel_open,checkout_open
```

Output: one JSON line per interaction (medians) on stdout; every run appended to `results.jsonl` (or `--out`). Exit code 1 when a median breaks the
interaction's `budget` (`reqs`, `readyMs`, `dataMs`, `inpMs`), so the same command is the regression gate.
`ignore` (paths) are listed but not counted (with `ignore_why`); a role with `optIn` runs only the interactions that name it in `roles`.

## Interactions file

`interactions.json`: `roles` (base URL, agent-browser auth profile, org) and `interactions`, each with `url`, `setup` steps, one `act` step and
an optional `ready` `{ sel, text }`. Steps: `click` (CSS), `find` ([role, accessible name]), `findText`, `fill`/`type` ([selector, text]), `press`,
`wait` (ms), `eval`, `open` (`__BASE__` and `{org}` are replaced). Add a line to cover a new interaction; nothing else changes.

## Method notes

- Time zero is the click's own event timestamp (arm.js), so CLI latency is not counted.
- "Settled" = the ready element is seen (if given) and no new Supabase request for 450 ms, max 10 s. Requests that start later are not counted.
- Every run is a fresh browser session (full page load, then `settleMs` for the screen and the picker preload).
- Local Supabase is unthrottled: ms are the client + local DB cost only. Request counts are the portable number; on prod every extra serial
  round trip adds its RTT. To time on stage, point a role's `base` at the stage URL with a stage auth profile (settle.js matches supabase.co too).
- Logins: auth profiles are saved by a human (`agent-browser auth save <name> --url … --username … --password-stdin`); passwords never pass through here.
