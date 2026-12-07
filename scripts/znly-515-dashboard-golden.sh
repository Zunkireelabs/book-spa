#!/usr/bin/env bash
# ZNLY-515 golden: get_dashboard's JSON (money to the paisa, pulse, branches, everything) must be IDENTICAL before and after migration 470 dropped
# branches[].needs (the client reads needs from get_dashboard_screen). Usage (LOCAL db, PG* env set):
#   scripts/znly-515-dashboard-golden.sh dump <dir>      # run once BEFORE 470, once AFTER (different dir)
#   scripts/znly-515-dashboard-golden.sh compare <before-dir> <after-dir>   # before has `needs` stripped; money etc. must match byte for byte
set -euo pipefail
export PGSSLMODE=disable
USERS="admin@smoke.test manager@smoke.test viewer@smoke.test admin@samis-import-qc.test restricted@smoke.test"
DATES="2026-11-19 2026-11-17 2026-12-04 2026-12-06"
dump() {
  mkdir -p "$1"
  for u in $USERS; do
    for d in $DATES; do
      for scope in all first; do
        out=$(psql -At -v u="$u" -v d="$d" -v scope="$scope" <<'SQL'
BEGIN;
CREATE FUNCTION pg_temp.as_user(p_email text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', (SELECT id FROM public.users WHERE email = p_email), 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated'; END $$;
SELECT CASE WHEN :'scope' = 'all' THEN array_agg(id) ELSE (array_agg(id ORDER BY name))[1:1] END AS ids FROM public.branches WHERE org_id = (SELECT org_id FROM public.users WHERE email = :'u') \gset
SELECT pg_temp.as_user(:'u');
SELECT public.get_dashboard(:'ids'::uuid[], :'d'::date)::text;
ROLLBACK;
SQL
)
        printf '%s\n' "$out" | grep -E '^\{' | head -1 > "$1/$u.$d.$scope.json"
      done
    done
  done
  echo "dumped $(ls "$1" | wc -l) files, $(cat "$1"/*.json | wc -c) bytes"
}
norm() { jq -S 'del(.branches[]?.needs)' "$1"; }
compare() {
  bad=0
  for f in "$1"/*.json; do
    b=$(basename "$f")
    # busy_now / state depend on the clock: today's file may differ by the minute, so only the fixed past dates are byte-compared
    if ! diff -q <(norm "$f") <(norm "$2/$b") >/dev/null; then echo "DIFF $b"; bad=1; fi
  done
  nn=$(cat "$2"/*.json | jq -s '[.[].branches[]? | has("needs")] | any')
  echo "after: any branch still has needs? $nn"; [ "$nn" = "false" ] || bad=1
  [ $bad -eq 0 ] && echo "GOLDEN OK: every file identical (needs aside)" || { echo "GOLDEN FAILED"; exit 1; }
}
case "${1:-}" in dump) dump "$2";; compare) compare "$2" "$3";; *) echo "usage: dump <dir> | compare <before> <after>"; exit 2;; esac
