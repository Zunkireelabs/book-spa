#!/usr/bin/env bash
# Fitness PR 4 (migration 549): two people for the last place in a course of 3 classes, sold at once. One gets all 3 classes, the other nothing.
# Also a course sale against a private booking on one of its days (both succeed), against the studio cancelling one of its dates (never a course
# with a class missing), and the same request sent twice at once (one sale). No deadlock.
# Needs COMMITTED rows, so it builds a ZZ549R studio in a LOCAL scratch database and removes it.
# Usage: PGURL=postgresql://postgres:postgres@127.0.0.1:54322/postgres bash supabase/tests/fitness-4-races.sh
set -euo pipefail
: "${PGURL:?set PGURL to the LOCAL database url}"
ROUNDS="${ROUNDS:-50}"
case "$PGURL" in *@127.0.0.1:*|*@localhost:*) ;; *) echo "refusing: local databases only"; exit 2;; esac
P="psql $PGURL -v ON_ERROR_STOP=1 -At -q"
TMP=$(mktemp -d)
ORG=54910000-0000-0000-0000-00000000000a; BR=54910000-0000-0000-0000-0000000000a1; R1=54910000-0000-0000-0000-0000000e00a1; R2=54910000-0000-0000-0000-0000000e00a2
TH=54910000-0000-0000-0000-000000000001; MGR=54910000-0000-0000-0000-000000000101; CL=54910000-0000-0000-0000-0000000f0002
SV=54910000-0000-0000-0000-0000000f0001; TH2=54910000-0000-0000-0000-000000000002
C=54910000-0000-0000-0000-000000000c0
CLAIMS="SET zenly.change_reason='ZZ549R'; SELECT set_config('request.jwt.claims', '{\"sub\":\"$MGR\",\"role\":\"authenticated\"}', false);"
cleanup() {
  $P -c "SET zenly.change_reason='ZZ549R cleanup'; SET app.class_write='on';
         DELETE FROM class_waitlist WHERE org_id = '$ORG'; DELETE FROM notifications WHERE user_id = '$MGR';
         DELETE FROM package_redemptions WHERE org_id = '$ORG'; DELETE FROM package_payment_requests WHERE created_by = '$MGR'; DELETE FROM package_payments WHERE org_id = '$ORG';
         DELETE FROM packages WHERE org_id = '$ORG'; DELETE FROM bookings WHERE branch_id = '$BR'; DELETE FROM class_sessions WHERE org_id = '$ORG'; DELETE FROM class_schedules WHERE org_id = '$ORG';
         DELETE FROM class_courses WHERE org_id = '$ORG'; DELETE FROM package_types WHERE org_id = '$ORG';
         DELETE FROM customers WHERE org_id = '$ORG'; DELETE FROM audit_logs WHERE branch_id = '$BR' OR changed_by = '$MGR';
         DELETE FROM user_branches WHERE user_id = '$MGR'; DELETE FROM users WHERE id = '$MGR'; DELETE FROM auth.users WHERE id = '$MGR';
         DELETE FROM rooms WHERE branch_id = '$BR'; DELETE FROM therapists WHERE branch_id = '$BR'; DELETE FROM services WHERE org_id = '$ORG';
         DELETE FROM audit_logs WHERE branch_id = '$BR'; DELETE FROM branches WHERE id = '$BR'; DELETE FROM organizations WHERE id = '$ORG';" >/dev/null \
    || { echo "CLEANUP FAILED: remove the ZZ549R org $ORG by hand"; return 1; }
}
trap 'rc=$?; cleanup || rc=1; rm -rf "$TMP"; exit $rc' EXIT
cleanup >/dev/null 2>&1 || true
$P >/dev/null <<SQL
SET zenly.change_reason='ZZ549R setup';
INSERT INTO organizations (id, name, code, slug, industry_type, require_customer_phone) VALUES ('$ORG', 'ZZ549R', 'ZZ549R', 'zz549r', 'fitness', false);
INSERT INTO branches (id, name, org_id, is_active, open_time, close_time) VALUES ('$BR', 'ZZ549R b', '$ORG', true, '05:00', '23:00');
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES ('$R1', '$BR', 'ZZ549R 1', 10, true), ('$R2', '$BR', 'ZZ549R 2', 10, true);
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff) VALUES ('$TH', '$BR', 'ZZ549R Asha', 'Female', '$ORG', true, true), ('$TH2', '$BR', 'ZZ549R Bina', 'Female', '$ORG', true, true);
INSERT INTO auth.users (id, email) VALUES ('$MGR', 'zz549r-mgr@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active) VALUES ('$MGR', 'zz549r-mgr@example.test', 'ZZ Manager', 'manager', '$BR', '$ORG', 'email', 'all', true);
INSERT INTO user_branches (user_id, branch_id) VALUES ('$MGR', '$BR');
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type, is_class, bookable_online, requires_therapist) VALUES ('$CL', 'ZZ549R class', 60, 500, '$ORG', 'fixed', true, false, false), ('$SV', 'ZZ549R private', 60, 1000, '$ORG', 'fixed', false, true, true);
INSERT INTO customers (id, org_id, branch_id, full_name, phone) SELECT ('$C' || n)::uuid, '$ORG', '$BR', 'ZZ549R ' || n, '+97798500000' || n || '0' FROM generate_series(1, 4) n;
SQL
# two commands at the same moment, in turn order
pair() {
  $P -c "$CLAIMS $1" >"$TMP/1" 2>&1 & p1=$!
  $P -c "$CLAIMS $2" >"$TMP/2" 2>&1 & p2=$!
  wait $p1 || true; wait $p2 || true
  grep -qi deadlock "$TMP/1" "$TMP/2" && dead=$((dead+1)); return 0
}
course() { $P -c "$CLAIMS SELECT public.class_create('$BR', '$CL', '{0,1,2,3,4,5,6}', '$1', NULL, '08:00', '$TH', '$R1', $2, '$1'::date + 2, false, 3000)->>'course_id';" | tail -1; }
sale() { echo "SELECT public.course_enrol('$1', '${C}$2', p_price => 3000, p_paid => 3000, p_tenders => '[{\"amount\": 3000, \"payment_mode\": \"Cash\"}]', p_request_id => ${3:-gen_random_uuid()});"; }
# "places sold / spots booked / places that do not hold a class on every open date"
sold() { $P -c "select (select count(*) from packages where course_id = '$1') || '/' || (select count(*) from bookings b join class_sessions c on c.id = b.class_session_id where c.course_id = '$1' and b.status = 'Confirmed')
  || '/' || (select count(*) from packages pk where course_id = '$1' and (select count(*) from class_sessions c where c.course_id = '$1' and c.status = 'open')
     <> (select count(*) from package_redemptions r join bookings b on b.id = r.booking_id where r.package_id = pk.id and b.status = 'Confirmed'))"; }
turn() { if [ $((i % 2)) = 0 ]; then pair "$1" "$2"; else pair "$2" "$1"; fi; }
last=0; private=0; cancel=0; twice=0; dead=0
for i in $(seq 1 "$ROUNDS"); do
  D=$($P -c "select (now() at time zone 'Asia/Kathmandu')::date + $((i * 3))")
  K=$(course "$D" 1)
  turn "$(sale "$K" 1)" "$(sale "$K" 2)"
  [ "$(sold "$K")" = 1/3/0 ] || { last=$((last+1)); sold "$K"; cat "$TMP/1" "$TMP/2"; }
  D2=$($P -c "select '$D'::date + 200"); K=$(course "$D2" 5)
  turn "$(sale "$K" 1)" "INSERT INTO bookings (branch_id, room_id, service_id, therapist_id, customer_name, date, start_time, status, base_amount, discount_amount, created_by) VALUES ('$BR', '$R2', '$SV', '$TH2', 'ZZ549R guest', '$D2'::date + 1, '08:00', 'Confirmed', 1000, 0, '$MGR');"
  [ "$(sold "$K")" = 1/3/0 ] && [ "$($P -c "select count(*) from bookings where branch_id = '$BR' and service_id = '$SV' and date = '$D2'::date + 1")" = 1 ] || { private=$((private+1)); sold "$K"; cat "$TMP/1" "$TMP/2"; }
  S=$($P -c "select id from class_sessions where course_id = '$K' order by date limit 1 offset 1")
  turn "$(sale "$K" 2)" "SELECT public.class_cancel('$S', NULL);"
  case "$(sold "$K")" in 2/4/0|1/2/0) ;; *) cancel=$((cancel+1)); sold "$K"; cat "$TMP/1" "$TMP/2";; esac   # 1/2/0: the sale was told the dates just changed
  RQ="'$($P -c "select gen_random_uuid()")'"
  before=$($P -c "select count(*) from packages where course_id = '$K'")
  pair "$(sale "$K" 3 "$RQ")" "$(sale "$K" 3 "$RQ")"
  [ "$($P -c "select count(*) from packages where course_id = '$K'")" = $((before+1)) ] && ! grep -q ERROR "$TMP/1" "$TMP/2" || { twice=$((twice+1)); cat "$TMP/1" "$TMP/2"; }
done
echo "rounds $ROUNDS: last place wrong $last, against a private booking $private, against a cancelled date $cancel, one request twice $twice, deadlocks $dead"
[ "$last" = 0 ] && [ "$private" = 0 ] && [ "$cancel" = 0 ] && [ "$twice" = 0 ] && [ "$dead" = 0 ] && echo "fitness-4 races PASSED"
