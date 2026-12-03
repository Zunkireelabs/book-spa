-- DATA FIX, NOT A MIGRATION (ZNLY-391). Puts one org's bookings/payments/tips back to the exact state the Fresha import left, after test work done
-- in Zennly on top of it. Owner's ruling: everything done in Zennly after the import was a test; the extra team member stays (this script never touches staff).
-- One transaction. Idempotent (a second run finds nothing to do and passes the same asserts). Keyed by booking_number, never by row order.
--
--   psql "$URL" -v ON_ERROR_STOP=1 -v org=samis -v import_t="'2026-11-23 00:15:00+00'" \
--        -v del_numbers="'BK-A,BK-B,...'"   -- the test bookings to DELETE (with their payments/tips/notifications)
--        -v edit_numbers="'BK-C,BK-D,...'"  -- imported bookings edited afterwards: restored from audit_logs.old_data (the first UPDATE after import_t = the import state)
--        -v keep_numbers="'BK-E,...'"     -- Zennly-made bookings the OWNER keeps (with their payments/tips): never deleted, excluded from the asserts' baseline; '' = none
--        -v ack_triggers="''"               -- comma list: bookings triggers you reviewed that this script may leave alone / disable (see NOTICE list), '' = none extra
--        -v dry=on|off                      -- DEFAULT on = everything runs, asserts included, then ROLLBACK. off = COMMIT
--        -f samis-reset-to-import-state.sql
--
-- What it does, in order:
--  0. snapshots every OTHER org (Nuad etc.) so the end can prove they did not move;
--  1. resolves the booking ids (aborts if a "delete" booking is older than import_t or carries Fresha money: that would be an imported row);
--  2. aborts if anything outside the handled set points at those bookings/payments (membership/voucher/stock/refund/invoice/referral/package/bill rows):
--     those need a decision, not a blind delete;
--  3. disables the bookings triggers (named in NOTICE; every one is re-enabled and asserted tgenabled='O' at the end);
--  4. deletes: test payments (all non-Fresha payments created after import_t, on any of the org's bookings), their tips, the notifications of the
--     deleted bookings, then the bookings (booking_therapists/combo items cascade);
--  5. restores each edited booking to its audit old_data (whole row, incl. updated_at);
--  6. asserts the org EXCLUDING the kept bookings (and their payments/tips) equals the import report: 935 bookings (Confirmed 146/Completed 555/Cancelled 213/No Show 21), base 1,976,464.00, discount 74,902.97,
--     547 payments (Cash 191 / 243,984.50, MobileBanking 310 / 418,181.63, Other 46 / 124,305.80), tips 221.00, and every other org unchanged.
-- Audit_logs rows written by the test work are KEPT (they are the record of what happened); the restore adds its own UPDATE rows.
\set ON_ERROR_STOP on
\if :{?dry}
\else
\set dry on
\endif
begin;
select set_config('fix.org', :'org', true), set_config('fix.t', :import_t, true), set_config('fix.del', :del_numbers, true), set_config('fix.edit', :edit_numbers, true), set_config('fix.ack', :ack_triggers, true), set_config('fix.keep', :keep_numbers, true);
\ir samis-reset-core.sql
\if :dry
select 'DRY RUN: rolled back, nothing written' as result;
rollback;
\else
select 'COMMITTED at ' || now() as result;
commit;
\endif
