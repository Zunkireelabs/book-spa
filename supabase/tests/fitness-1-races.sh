#!/usr/bin/env bash
# Fitness PR 1 (migration 546): a class and a private booking created at the same moment for one instructor. Exactly one
# wins and there is no deadlock. Needs COMMITTED rows, so it builds a ZZ546R studio in a LOCAL scratch database and removes it.
# Usage: PGURL=postgresql://postgres:postgres@127.0.0.1:54322/postgres bash supabase/tests/fitness-1-races.sh
set -euo pipefail
: "${PGURL:?set PGURL to the LOCAL database url}"
ROUNDS="${ROUNDS:-50}"
case "$PGURL" in *@127.0.0.1:*|*@localhost:*) ;; *) echo "refusing: local databases only"; exit 2;; esac
P="psql $PGURL -v ON_ERROR_STOP=1 -At -q"
TMP=$(mktemp -d)
ORG=54610000-0000-0000-0000-00000000000a; BR=54610000-0000-0000-0000-0000000000a1; R1=54610000-0000-0000-0000-0000000e00a1; R2=54610000-0000-0000-0000-0000000e00a2
TH=54610000-0000-0000-0000-000000000001; MGR=54610000-0000-0000-0000-000000000101; SV=54610000-0000-0000-0000-0000000f0001; CL=54610000-0000-0000-0000-0000000f0002
CLAIMS="SELECT set_config('request.jwt.claims', '{\"sub\":\"$MGR\",\"role\":\"authenticated\"}', false);"
cleanup() {
  $P -c "SET zenly.change_reason='ZZ546R cleanup';
         DELETE FROM class_sessions WHERE org_id = '$ORG'; DELETE FROM notifications WHERE user_id = '$MGR';
         DELETE FROM bookings WHERE branch_id = '$BR'; DELETE FROM audit_logs WHERE branch_id = '$BR' OR changed_by = '$MGR';
         DELETE FROM user_branches WHERE user_id = '$MGR'; DELETE FROM users WHERE id = '$MGR'; DELETE FROM auth.users WHERE id = '$MGR';
         DELETE FROM rooms WHERE branch_id = '$BR'; DELETE FROM therapists WHERE branch_id = '$BR'; DELETE FROM services WHERE org_id = '$ORG';
         DELETE FROM audit_logs WHERE branch_id = '$BR'; DELETE FROM branches WHERE id = '$BR'; DELETE FROM organizations WHERE id = '$ORG';" >/dev/null \
    || { echo "CLEANUP FAILED: remove the ZZ546R org $ORG by hand"; return 1; }
}
trap 'rc=$?; cleanup || rc=1; rm -rf "$TMP"; exit $rc' EXIT
cleanup >/dev/null 2>&1 || true
$P >/dev/null <<SQL
SET zenly.change_reason='ZZ546R setup';
INSERT INTO organizations (id, name, code, slug, industry_type, require_customer_phone) VALUES ('$ORG', 'ZZ546R', 'ZZ546R', 'zz546r', 'fitness', false);
INSERT INTO branches (id, name, org_id, is_active, open_time, close_time) VALUES ('$BR', 'ZZ546R b', '$ORG', true, '05:00', '23:00');
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES ('$R1', '$BR', 'ZZ546R 1', 10, true), ('$R2', '$BR', 'ZZ546R 2', 10, true);
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff) VALUES ('$TH', '$BR', 'ZZ546R Asha', 'Female', '$ORG', true, true);
INSERT INTO auth.users (id, email) VALUES ('$MGR', 'zz546r-mgr@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active) VALUES ('$MGR', 'zz546r-mgr@example.test', 'ZZ Manager', 'manager', '$BR', '$ORG', 'email', 'all', true);
INSERT INTO user_branches (user_id, branch_id) VALUES ('$MGR', '$BR');
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type, is_combo) VALUES ('$SV', 'ZZ546R private', 60, 1000, '$ORG', 'fixed', false);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type, is_class, bookable_online, requires_therapist) VALUES ('$CL', 'ZZ546R class', 60, 500, '$ORG', 'fixed', true, false, false);
SQL
both=0; none=0; dead=0
for i in $(seq 1 "$ROUNDS"); do
  D=$($P -c "select (now() at time zone 'Asia/Kathmandu')::date + 3 + $i")
  A="SET zenly.change_reason='ZZ546R'; $CLAIMS SELECT public.class_create('$BR', '$CL', NULL, NULL, '$D', '10:00', '$TH', '$R1', 5);"
  B="SET zenly.change_reason='ZZ546R'; $CLAIMS INSERT INTO bookings (branch_id, room_id, service_id, therapist_id, customer_name, date, start_time, status, base_amount, discount_amount) VALUES ('$BR', '$R2', '$SV', '$TH', 'ZZ546R guest', '$D', '10:00', 'Confirmed', 1000, 0);"
  if [ $((i % 2)) = 0 ]; then first="$A"; second="$B"; else first="$B"; second="$A"; fi
  $P -c "$first" >"$TMP/1" 2>&1 & p1=$!
  $P -c "$second" >"$TMP/2" 2>&1 & p2=$!
  wait $p1 || true; wait $p2 || true
  grep -qi deadlock "$TMP/1" "$TMP/2" && dead=$((dead+1))
  n=$($P -c "select (select count(*) from class_sessions where org_id = '$ORG' and date = '$D' and status = 'open') + (select count(*) from bookings where branch_id = '$BR' and date = '$D')")
  [ "$n" -gt 1 ] && both=$((both+1))
  [ "$n" -lt 1 ] && { none=$((none+1)); cat "$TMP/1" "$TMP/2"; }
done
echo "rounds $ROUNDS: both won $both, neither $none, deadlocks $dead"
[ "$both" = 0 ] && [ "$none" = 0 ] && [ "$dead" = 0 ] && echo "fitness-1 races PASSED"
