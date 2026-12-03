#!/usr/bin/env bash
# ZNLY-480: a fresh database = prod's structure (supabase/baseline/prod-baseline.sql) + every migration prod does not have yet, applied the way a
# deploy applies them (scripts/migrate-apply.sh). Target: an EMPTY local Supabase database (CI's `supabase db start`), via PG* env vars.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${PGHOST:?}" "${PGPORT:?}" "${PGUSER:?}" "${PGDATABASE:?}"
case "$PGHOST" in 127.0.0.1|localhost|host.docker.internal) ;; *) echo "db-up.sh only runs on a local database (PGHOST=$PGHOST)"; exit 2;; esac
export PGSSLMODE=disable
psql -q -v ON_ERROR_STOP=1 -c "select 1 from public.schema_migrations limit 0" >/dev/null 2>&1 && { echo "refusing: public.schema_migrations exists (not an empty database)"; exit 2; }
psql -q -v ON_ERROR_STOP=1 -c "create extension if not exists pg_net; create extension if not exists pg_cron; create extension if not exists btree_gist;" >/dev/null
psql -q -v ON_ERROR_STOP=1 -f supabase/baseline/prod-baseline.sql >/dev/null
echo "baseline loaded: prod at migration $(psql -Atc "select max(version::int) from public.schema_migrations where version ~ '^[0-9]+\$'")"
psql -q -v ON_ERROR_STOP=1 -f supabase/baseline/reference-data.sql >/dev/null
scripts/migrate-apply.sh local
