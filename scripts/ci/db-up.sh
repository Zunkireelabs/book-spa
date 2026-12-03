#!/usr/bin/env bash
# ZNLY-480: a fresh database = prod's structure (supabase/baseline/prod-baseline.sql) + every migration prod does not have yet, applied the way a
# deploy applies them (scripts/migrate-apply.sh). Target: an EMPTY local Supabase database (CI's `supabase db start`), via PG* env vars.
# Privileges, exactly as on prod: a fresh Supabase DB has default privileges that grant every NEW object in public to anon/authenticated. Loading
# prod's objects under them would add grants prod removed (a dump records only grants/revokes against the built-in default). So: defaults OFF,
# load prod's objects with prod's own grants, then prod's defaults ON (supabase/baseline/default-privileges.sql) before the new migrations run.
# That needs the cluster superuser (PGSUPERUSER, default supabase_admin; same password as PGUSER on local Supabase).
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${PGHOST:?}" "${PGPORT:?}" "${PGUSER:?}" "${PGDATABASE:?}"
case "$PGHOST" in 127.0.0.1|localhost|host.docker.internal) ;; *) echo "db-up.sh only runs on a local database (PGHOST=$PGHOST)"; exit 2;; esac
export PGSSLMODE=disable
SU="${PGSUPERUSER:-supabase_admin}"
psql -q -v ON_ERROR_STOP=1 -c "select 1 from public.schema_migrations limit 0" >/dev/null 2>&1 && { echo "refusing: public.schema_migrations exists (not an empty database)"; exit 2; }
psql -q -v ON_ERROR_STOP=1 -c "create extension if not exists pg_net; create extension if not exists pg_cron; create extension if not exists btree_gist;" >/dev/null
psql -q -v ON_ERROR_STOP=1 -U "$SU" >/dev/null <<'SQL'
SET client_min_messages = warning;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public REVOKE ALL ON TABLES FROM postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public REVOKE ALL ON SEQUENCES FROM postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM postgres, anon, authenticated, service_role;
SQL
psql -q -v ON_ERROR_STOP=1 -f supabase/baseline/prod-baseline.sql >/dev/null
echo "baseline loaded: prod at migration $(psql -Atc "select max(version::int) from public.schema_migrations where version ~ '^[0-9]+\$'")"
psql -q -v ON_ERROR_STOP=1 -f supabase/baseline/reference-data.sql >/dev/null
psql -q -v ON_ERROR_STOP=1 -U "$SU" -f supabase/baseline/default-privileges.sql >/dev/null
scripts/migrate-apply.sh local
