#!/usr/bin/env bash
# Fitness PR 2 (migration 547): two people for the last spot, booking while the class is cancelled or moved, two staff giving the
# last spot to two waiting people. No overbooking, no booked person in a cancelled class, every spot on its class's day, no deadlock.
# Needs COMMITTED rows, so it builds a ZZ547R studio in a LOCAL scratch database and removes it.
# Usage: PGURL=postgresql://postgres:postgres@127.0.0.1:54322/postgres bash supabase/tests/fitness-2-races.sh
set -euo pipefail
: "${PGURL:?set PGURL to the LOCAL database url}"
ROUNDS="${ROUNDS:-50}"
case "$PGURL" in *@127.0.0.1:*|*@localhost:*) ;; *) echo "refusing: local databases only"; exit 2;; esac
P="psql $PGURL -v ON_ERROR_STOP=1 -At -q"
TMP=$(mktemp -d)
ORG=54710000-0000-0000-0000-00000000000a; BR=54710000-0000-0000-0000-0000000000a1; R1=54710000-0000-0000-0000-0000000e00a1
TH=54710000-0000-0000-0000-000000000001; MGR=54710000-0000-0000-0000-000000000101; CL=54710000-0000-0000-0000-0000000f0002
C=54710000-0000-0000-0000-000000000c0
CLAIMS="SET zenly.change_reason='ZZ547R'; SELECT set_config('request.jwt.claims', '{\"sub\":\"$MGR\",\"role\":\"authenticated\"}', false);"
cleanup() {
  $P -c "SET zenly.change_reason='ZZ547R cleanup'; SET app.class_write='on';
         DELETE FROM class_waitlist WHERE org_id = '$ORG'; DELETE FROM notifications WHERE user_id = '$MGR';
         DELETE FROM bookings WHERE branch_id = '$BR'; DELETE FROM class_sessions WHERE org_id = '$ORG';
         DELETE FROM customers WHERE org_id = '$ORG'; DELETE FROM audit_logs WHERE branch_id = '$BR' OR changed_by = '$MGR';
         DELETE FROM user_branches WHERE user_id = '$MGR'; DELETE FROM users WHERE id = '$MGR'; DELETE FROM auth.users WHERE id = '$MGR';
         DELETE FROM rooms WHERE branch_id = '$BR'; DELETE FROM therapists WHERE branch_id = '$BR'; DELETE FROM services WHERE org_id = '$ORG';
         DELETE FROM audit_logs WHERE branch_id = '$BR'; DELETE FROM branches WHERE id = '$BR'; DELETE FROM organizations WHERE id = '$ORG';" >/dev/null \
    || { echo "CLEANUP FAILED: remove the ZZ547R org $ORG by hand"; return 1; }
}
trap 'rc=$?; cleanup || rc=1; rm -rf "$TMP"; exit $rc' EXIT
cleanup >/dev/null 2>&1 || true
$P >/dev/null <<SQL
SET zenly.change_reason='ZZ547R setup';
INSERT INTO organizations (id, name, code, slug, industry_type, require_customer_phone) VALUES ('$ORG', 'ZZ547R', 'ZZ547R', 'zz547r', 'fitness', false);
INSERT INTO branches (id, name, org_id, is_active, open_time, close_time) VALUES ('$BR', 'ZZ547R b', '$ORG', true, '05:00', '23:00');
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES ('$R1', '$BR', 'ZZ547R 1', 10, true);
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff) VALUES ('$TH', '$BR', 'ZZ547R Asha', 'Female', '$ORG', true, true);
INSERT INTO auth.users (id, email) VALUES ('$MGR', 'zz547r-mgr@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active) VALUES ('$MGR', 'zz547r-mgr@example.test', 'ZZ Manager', 'manager', '$BR', '$ORG', 'email', 'all', true);
INSERT INTO user_branches (user_id, branch_id) VALUES ('$MGR', '$BR');
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type, is_class, bookable_online, requires_therapist) VALUES ('$CL', 'ZZ547R class', 60, 500, '$ORG', 'fixed', true, false, false);
INSERT INTO customers (id, org_id, branch_id, full_name, phone) SELECT ('$C' || n)::uuid, '$ORG', '$BR', 'ZZ547R ' || n, '+97798480000' || n || '0' FROM generate_series(1, 4) n;
SQL
# two commands at the same moment, in turn order
pair() {
  $P -c "$CLAIMS $1" >"$TMP/1" 2>&1 & p1=$!
  $P -c "$CLAIMS $2" >"$TMP/2" 2>&1 & p2=$!
  wait $p1 || true; wait $p2 || true
  grep -qi deadlock "$TMP/1" "$TMP/2" && dead=$((dead+1)); return 0
}
class() { $P -c "$CLAIMS SELECT public.class_create('$BR', '$CL', NULL, NULL, '$1', '$2', '$TH', '$R1', 1);" >/dev/null; $P -c "select id from class_sessions where org_id = '$ORG' and date = '$1' and start_time = '$2'"; }
spots() { $P -c "select count(*) from bookings where class_session_id = '$1' and status = 'Confirmed'"; }
over=0; none=0; ghost=0; astray=0; dead=0
for i in $(seq 1 "$ROUNDS"); do
  D=$($P -c "select (now() at time zone 'Asia/Kathmandu')::date + 3 + $i")
  S=$(class "$D" 08:00)
  pair "SELECT public.class_book('$S', '${C}1');" "SELECT public.class_book('$S', '${C}2');"
  n=$(spots "$S"); [ "$n" -gt 1 ] && over=$((over+1)); [ "$n" -lt 1 ] && { none=$((none+1)); cat "$TMP/1" "$TMP/2"; }

  # the last spot, given to two waiting people
  $P -c "$CLAIMS SELECT public.class_wait_add('$S', '${C}3'); SELECT public.class_wait_add('$S', '${C}4');
         SELECT public.class_cancel_spot((SELECT id FROM bookings WHERE class_session_id = '$S' AND status = 'Confirmed'));" >/dev/null
  pair "SELECT public.class_wait_book((SELECT id FROM class_waitlist WHERE class_session_id = '$S' AND customer_id = '${C}3'));" \
       "SELECT public.class_wait_book((SELECT id FROM class_waitlist WHERE class_session_id = '$S' AND customer_id = '${C}4'));"
  n=$(spots "$S"); [ "$n" -gt 1 ] && over=$((over+1)); [ "$n" -lt 1 ] && { none=$((none+1)); cat "$TMP/1" "$TMP/2"; }

  S=$(class "$D" 10:00)
  a="SELECT public.class_book('$S', '${C}1');"; b="SELECT public.class_cancel('$S', NULL);"
  if [ $((i % 2)) = 0 ]; then pair "$a" "$b"; else pair "$b" "$a"; fi
  [ "$(spots "$S")" = 0 ] || ghost=$((ghost+1))

  S=$(class "$D" 12:00)
  a="SELECT public.class_book('$S', '${C}1');"; b="SELECT public.class_change('$S', '$D'::date + 100, '14:00', '$TH', '$R1', 1);"
  if [ $((i % 2)) = 0 ]; then pair "$a" "$b"; else pair "$b" "$a"; fi
  [ "$($P -c "select count(*) from bookings b join class_sessions c on c.id = b.class_session_id where c.id = '$S' and (b.date, b.start_time) is distinct from (c.date, c.start_time)")" = 0 ] || astray=$((astray+1))
done
echo "rounds $ROUNDS: overbooked $over, spot given to nobody $none, booked in a cancelled class $ghost, spot not on its class's day $astray, deadlocks $dead"
[ "$over" = 0 ] && [ "$none" = 0 ] && [ "$ghost" = 0 ] && [ "$astray" = 0 ] && [ "$dead" = 0 ] && echo "fitness-2 races PASSED"
