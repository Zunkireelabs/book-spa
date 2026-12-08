#!/usr/bin/env bash
# ZNLY-480: runs every supabase/tests/*.sql against the database db-up.sh built (prod's structure + pending migrations).
# Isolation: the built database is copied ONCE into a template (zt_base); each test then runs in its own fresh copy (zt_run), so a test that
# commits its made-up rows (several do, to test permissions across transactions) can never affect another test, and a re-run is identical.
# Copying a database needs no other session on the source: Supabase's background workers (pg_cron, pg_net) sit on "postgres", so they are
# stopped for that one instant, which needs the cluster superuser (PGSUPERUSER, default supabase_admin; local Supabase password = postgres).
# The copies are OWNED BY postgres, like the real database: as owner, postgres is a pg_database_owner member and so has CREATE on public (a copy owned
# by the superuser silently takes that away; the test's own CREATE OR REPLACE FUNCTION failed on it).
# supabase/tests/fixtures/*.sql (made-up tenants) go into the template first. Any failure fails the job, with the first error of each failing
# test printed. supabase/tests/one-off/ is not run (see its README).
set -uo pipefail
cd "$(dirname "$0")/../.."
case "${PGHOST:?}" in 127.0.0.1|localhost|host.docker.internal) ;; *) echo "local databases only"; exit 2;; esac
export PGSSLMODE=disable
SU="${PGSUPERUSER:-supabase_admin}"; SRC="${PGDATABASE:?}"
su() { psql -q -v ON_ERROR_STOP=1 -U "$SU" -d "$SRC" "$@"; }
su -c "drop database if exists zt_run" -c "drop database if exists zt_base" >/dev/null
su -c "select pg_terminate_backend(pid) from pg_stat_activity where datname = '$SRC' and pid <> pg_backend_pid()" -c "create database zt_base template $SRC owner postgres" >/dev/null \
  || { echo "could not copy the built database (another session on $SRC?)"; exit 1; }
# fixtures/ = shared made-up tenants only; an old function body for an identity test goes in tests/old-bodies/
for fx in supabase/tests/fixtures/*.sql; do   # made-up test tenants several tests share, loaded once into the template
  psql -q -v ON_ERROR_STOP=1 -d zt_base -f "$fx" >/dev/null || { echo "fixture failed: $fx"; exit 1; }
done
pass=0; fail=0
for f in supabase/tests/*.sql; do
  su -c "drop database if exists zt_run" -c "create database zt_run template zt_base owner postgres" >/dev/null || { echo "could not make a fresh copy for $f"; exit 1; }
  out=$(psql -q -v ON_ERROR_STOP=1 -d zt_run -f "$f" 2>&1); rc=$?
  # some tests print one PASS/FAIL line per case instead of stopping: a FAIL line fails the test even when psql exits 0
  bad=$(printf '%s\n' "$out" | grep -m1 -E 'ERROR|FATAL|(^|[^A-Za-z])FAIL([^A-Za-z]|$)')
  if [ $rc -eq 0 ] && [ -z "$bad" ]; then pass=$((pass+1)); echo "PASS $(basename "$f")"
  else fail=$((fail+1)); echo "FAIL $(basename "$f"): ${bad:-psql exit $rc}"; fi
done
su -c "drop database if exists zt_run" -c "drop database if exists zt_base" >/dev/null
echo "database tests: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
