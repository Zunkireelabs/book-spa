#!/usr/bin/env bash
# ZNLY-480: runs every supabase/tests/*.sql against the database db-up.sh built (prod's structure + pending migrations). Each test makes its own
# made-up tenant, checks with ASSERT and rolls back. Any failure fails the job, with the first error of each failing test printed.
set -uo pipefail
cd "$(dirname "$0")/../.."
case "${PGHOST:?}" in 127.0.0.1|localhost|host.docker.internal) ;; *) echo "local databases only"; exit 2;; esac
export PGSSLMODE=disable
pass=0; fail=0
for f in supabase/tests/*.sql; do
  out=$(psql -q -v ON_ERROR_STOP=1 -f "$f" 2>&1)
  if [ $? -eq 0 ]; then pass=$((pass+1)); echo "PASS $(basename "$f")"
  else fail=$((fail+1)); echo "FAIL $(basename "$f"): $(printf '%s\n' "$out" | grep -m1 -E 'ERROR|FATAL')"; fi
done
echo "database tests: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
