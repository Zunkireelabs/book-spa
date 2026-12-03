# Fresha import (ZNLY-391, child of ZNLY-245)

Imports a Fresha export (Clients, Team members, Service Menu, Products, Appointments, Sales, Payments) into ONE beauty org.
**Client data never enters git**: the script reads the export from `--export <dir>`; reports go to `temp_ss/client-data/` (gitignored).

```
node scripts/import-fresha/import.mjs --export <dir> --org <slug> --admin-email <org admin> --staff-gender Female \
     --db postgresql://... [--phase setup|history|all] [--dry-run]
```
- Phase B (setup) refuses a non-empty org. Phase C (history) is idempotent: `bookings.client_request_id` = uuid5 of the Fresha appointment ref;
  payments by note `Fresha pay <no> inv <no> appt <ref>`, tips by `Fresha tip inv <no>`. A re-run or the final delta inserts only new refs and
  REPORTS changed ones (never overwrites). Money not attached to a booking is never imported and is re-listed on every run.
- Prerequisites on the org: `allow_staff_overlap = true`, `require_customer_phone = false` (mig 424/425), an active admin user.
- Phase C disables a named list of triggers inside its one transaction (list + reasons in `lib/history.js`), re-enables them and asserts
  `tgenabled = 'O'` before commit. Every imported booking is re-read and must equal Fresha price/discount/duration.
- Refuses a non-local DB host without `--allow-remote`.
- Tests: `npx vitest run scripts/import-fresha` (made-up rows only). Local rehearsal on a scratch DB copy:
  `scripts/import-fresha/test/rehearse-local.sh <export-dir>` (stubs the 424/425 flags, qc-snapshot before/after, `WRITER=1` adds the concurrent-writer proof);
  `test/spotcheck.mjs` compares a random sample with the CSV.

## Delta with `--apply-changes` (ZNLY-391)
`--phase delta|history --apply-changes` applies Fresha's changes (status, price, discount, date, time, duration, staff, service) to bookings that already exist,
in the same transaction: fields first, payments next, status last. Without the flag changes are only listed. Guards (`lib/apply.js`): a booking is left alone
and listed with its reason when a user other than the import admin touched it (audit_logs), a payment was recorded in Zennly, its stored status is not Confirmed,
or Fresha says Cancelled/No Show while money is attached (no refund handling). The payments of a skipped booking are not added (listed as held). Reconciliation
expects Fresha's values for applied rows and the stored ones for skipped rows; any mismatch aborts the whole run. A boundary day exported in two CSVs counts once.
`stage-export.sh <flat-dir> <older-export> <out>` builds the 7-subfolder layout from a flat folder; files missing there fall back to the older export (flagged).

`--reset-sql supabase/data-fixes/samis-reset-core.sql --reset-t <ts> --reset-del <BK-..> --reset-edit <BK-..>` runs the test-work cleanup (supabase/data-fixes) INSIDE the importer's transaction before the delta,
so `--dry-run` rolls both back and the delta sees the cleaned state (guard-after defaults to the transaction time). The psql wrapper `samis-reset-to-import-state.sql` does the same standalone (`-v dry=on` default = rollback, `-v dry=off` = commit).

`--gone-refs '#REF,...'` (with `--apply-changes`): appointments that are in Zennly but were deleted in Fresha are CANCELLED (never deleted) with `cancellation_reason` "Removed in Fresha (not in the 3 Dec export)", only when the booking is still Confirmed, has no payment/tip, was not edited in Zennly (audit, after `--guard-after`), is not on the keep-list and its date is inside the range the new files cover. A ref that IS in the new export, or is not a booking of this org, aborts the run. Listed in the report (`history.gone`) and the owner sheet; a second run reports them as already done.
