#!/usr/bin/env bash
# Fitness PR 3 (migration 548): one class left in the pack and two classes booked at once. One succeeds, no deadlock.
# Also one pack's rest collected twice at once: never more than what is left.
# Needs COMMITTED rows, so it builds a ZZ548R studio in a LOCAL scratch database and removes it.
# Usage: PGURL=postgresql://postgres:postgres@127.0.0.1:54322/postgres bash supabase/tests/fitness-3-races.sh
set -euo pipefail
: "${PGURL:?set PGURL to the LOCAL database url}"
ROUNDS="${ROUNDS:-50}"
case "$PGURL" in *@127.0.0.1:*|*@localhost:*) ;; *) echo "refusing: local databases only"; exit 2;; esac
P="psql $PGURL -v ON_ERROR_STOP=1 -At -q"
TMP=$(mktemp -d)
ORG=54810000-0000-0000-0000-00000000000a; BR=54810000-0000-0000-0000-0000000000a1; R1=54810000-0000-0000-0000-0000000e00a1
TH=54810000-0000-0000-0000-000000000001; MGR=54810000-0000-0000-0000-000000000101; CL=54810000-0000-0000-0000-0000000f0002
TYPE=54810000-0000-0000-0000-00000000cc01
C=54810000-0000-0000-0000-000000000c0
CLAIMS="SET zenly.change_reason='ZZ548R'; SELECT set_config('request.jwt.claims', '{\"sub\":\"$MGR\",\"role\":\"authenticated\"}', false);"
cleanup() {
  $P -c "SET zenly.change_reason='ZZ548R cleanup'; SET app.class_write='on';
         DELETE FROM class_waitlist WHERE org_id = '$ORG'; DELETE FROM notifications WHERE user_id = '$MGR';
         DELETE FROM package_redemptions WHERE org_id = '$ORG'; DELETE FROM package_payment_requests WHERE created_by = '$MGR'; DELETE FROM package_payments WHERE org_id = '$ORG';
         DELETE FROM packages WHERE org_id = '$ORG'; DELETE FROM package_types WHERE org_id = '$ORG'; DELETE FROM bookings WHERE branch_id = '$BR'; DELETE FROM class_sessions WHERE org_id = '$ORG';
         DELETE FROM customers WHERE org_id = '$ORG'; DELETE FROM audit_logs WHERE branch_id = '$BR' OR changed_by = '$MGR';
         DELETE FROM user_branches WHERE user_id = '$MGR'; DELETE FROM users WHERE id = '$MGR'; DELETE FROM auth.users WHERE id = '$MGR';
         DELETE FROM rooms WHERE branch_id = '$BR'; DELETE FROM therapists WHERE branch_id = '$BR'; DELETE FROM services WHERE org_id = '$ORG';
         DELETE FROM audit_logs WHERE branch_id = '$BR'; DELETE FROM branches WHERE id = '$BR'; DELETE FROM organizations WHERE id = '$ORG';" >/dev/null \
    || { echo "CLEANUP FAILED: remove the ZZ548R org $ORG by hand"; return 1; }
}
trap 'rc=$?; cleanup || rc=1; rm -rf "$TMP"; exit $rc' EXIT
cleanup >/dev/null 2>&1 || true
$P >/dev/null <<SQL
SET zenly.change_reason='ZZ548R setup';
INSERT INTO organizations (id, name, code, slug, industry_type, require_customer_phone) VALUES ('$ORG', 'ZZ548R', 'ZZ548R', 'zz548r', 'fitness', false);
INSERT INTO branches (id, name, org_id, is_active, open_time, close_time) VALUES ('$BR', 'ZZ548R b', '$ORG', true, '05:00', '23:00');
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES ('$R1', '$BR', 'ZZ548R 1', 10, true);
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff) VALUES ('$TH', '$BR', 'ZZ548R Asha', 'Female', '$ORG', true, true);
INSERT INTO auth.users (id, email) VALUES ('$MGR', 'zz548r-mgr@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active) VALUES ('$MGR', 'zz548r-mgr@example.test', 'ZZ Manager', 'manager', '$BR', '$ORG', 'email', 'all', true);
INSERT INTO user_branches (user_id, branch_id) VALUES ('$MGR', '$BR');
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type, is_class, bookable_online, requires_therapist) VALUES ('$CL', 'ZZ548R class', 60, 500, '$ORG', 'fixed', true, false, false);
INSERT INTO customers (id, org_id, branch_id, full_name, phone) SELECT ('$C' || n)::uuid, '$ORG', '$BR', 'ZZ548R ' || n, '+97798490000' || n || '0' FROM generate_series(1, 4) n;
INSERT INTO package_types (id, org_id, name, service_ids, default_sessions, standard_price) VALUES ('$TYPE', '$ORG', 'ZZ548R pack', ARRAY['$CL'::uuid], 1, 1000);
SQL
# two commands at the same moment, in turn order
pair() {
  $P -c "$CLAIMS $1" >"$TMP/1" 2>&1 & p1=$!
  $P -c "$CLAIMS $2" >"$TMP/2" 2>&1 & p2=$!
  wait $p1 || true; wait $p2 || true
  grep -qi deadlock "$TMP/1" "$TMP/2" && dead=$((dead+1)); return 0
}
class() { $P -c "$CLAIMS SELECT public.class_create('$BR', '$CL', NULL, NULL, '$1', '$2', '$TH', '$R1', 1);" >/dev/null; $P -c "select id from class_sessions where org_id = '$ORG' and date = '$1' and start_time = '$2'"; }
over=0; none=0; paid=0; dead=0
for i in $(seq 1 "$ROUNDS"); do
  D=$($P -c "select (now() at time zone 'Asia/Kathmandu')::date + 3 + $i")
  A=$(class "$D" 08:00); B=$(class "$D" 10:00); E=$(class "$($P -c "select '$D'::date + 100")" 08:00)
  PK=$($P -c "$CLAIMS SELECT (public.issue_package('$ORG', '$BR', '$TYPE', '${C}1', NULL, NULL, NULL, (now() + interval '1 year')::date, 0, NULL, NULL, NULL, NULL, 'ZZ')).id;" | tail -1)
  a="SELECT public.class_book('$A', '${C}1', p_package => '$PK');"; b="SELECT public.class_book('$([ $((i % 2)) = 0 ] && echo "$B" || echo "$E")', '${C}1', p_package => '$PK');"
  if [ $((i % 2)) = 0 ]; then pair "$a" "$b"; else pair "$b" "$a"; fi   # the same day, or two days that share no day lock
  n=$($P -c "select count(*) from package_redemptions where package_id = '$PK'"); s=$($P -c "select count(*) from bookings where class_session_id in ('$A', '$B', '$E') and status = 'Confirmed'")
  if [ "$n" -gt 1 ] || [ "$s" -gt 1 ]; then over=$((over+1)); fi
  if [ "$n" -lt 1 ] || [ "$s" -lt 1 ]; then none=$((none+1)); cat "$TMP/1" "$TMP/2"; fi

  t="'[{\"amount\": 700, \"payment_mode\": \"Cash\"}]'"
  pair "SELECT public.class_pack_collect('$PK', $t, gen_random_uuid());" "SELECT public.class_pack_collect('$PK', $t, gen_random_uuid());"
  [ "$($P -c "select paid_amount = 700 and (select sum(amount) from package_payments where package_id = '$PK') = 700 from packages where id = '$PK'")" = t ] || paid=$((paid+1))
done
echo "rounds $ROUNDS: used more than the pack holds $over, booked by nobody $none, rest collected twice $paid, deadlocks $dead"
[ "$over" = 0 ] && [ "$none" = 0 ] && [ "$paid" = 0 ] && [ "$dead" = 0 ] && echo "fitness-3 races PASSED"
