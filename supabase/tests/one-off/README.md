# One-off migration tests (not run by CI)
Each checks a one-time data move and needs a database from BEFORE its migration (e.g. `znly-205-pre377-setup.sql` runs before migration 377).
CI builds today's structure (prod baseline + pending migrations), where the move already happened, so these cannot run there. Kept as the record of how the move was checked.
