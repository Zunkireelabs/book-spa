#!/usr/bin/env bash
# ZNLY-748 AC6 (concurrent) + AC8 (a real anon / authenticated call). Needs COMMITTED rows, so it builds a ZZ748C branch in the local smoke org and removes it again.
# Usage: PGURL=postgresql://postgres:postgres@127.0.0.1:56422/postgres bash supabase/tests/znly-748-concurrent.sh   -> prints "748 concurrent PASSED"
set -euo pipefail
: "${PGURL:?set PGURL to the LOCAL database url}"
P="psql $PGURL -v ON_ERROR_STOP=1 -At -q"
# Local only, judged by the address psql really dialled after parsing every option (\conninfo: "Host Address" when a name was resolved, else "Host";
# no text match on the URL, where "localhost" can sit in a password or be overridden by hostaddr=), and only the smoke DB.
CONN=$($P -c '\conninfo') || { echo "refusing: cannot connect"; exit 2; }
SERVER=$(printf '%s\n' "$CONN" | awk -F'|' '$1 == "Host Address" { a = $2 } $1 == "Host" { h = $2 } END { print (a != "" ? a : h) }')
case "$SERVER" in 127.0.0.1|::1) ;; *) echo "refusing: psql connected to '$SERVER', not a loopback address"; exit 2;; esac
[ "$($P -c "select count(*) from users where email = 'admin@smoke.test'")" = 1 ] || { echo "refusing: not the local smoke database (no admin@smoke.test)"; exit 2; }
TMP=$(mktemp -d)                                            # every output file of this run; removed on exit
read -r FLAGS_MBE FLAGS_MSB <<<"$($P -F' ' -c "select o.marketplace_booking_enabled, o.multi_service_bookings from organizations o join users u on u.org_id = o.id where u.email = 'admin@smoke.test'")"
D=$($P -c "select (current_date + 20)::text")
KEY=$(uuidgen | tr 'A-Z' 'a-z')
cleanup() {
  $P -c "SET zenly.change_reason='ZZ748C cleanup';
         DELETE FROM online_visit_requests WHERE visit_id IN (SELECT visit_id FROM bookings WHERE customer_name LIKE 'ZZ748C%');
         DELETE FROM bookings WHERE customer_name LIKE 'ZZ748C%';
         DELETE FROM customers WHERE full_name LIKE 'ZZ748C%';
         DELETE FROM rooms WHERE name LIKE 'ZZ748C%'; DELETE FROM therapists WHERE name LIKE 'ZZ748C%';
         DELETE FROM services WHERE name LIKE 'ZZ748C%';
         DELETE FROM audit_logs WHERE branch_id IN (SELECT id FROM branches WHERE name IN ('ZZ748C b', 'ZZ748C r', 'ZZ748C x')); -- last: the deletes above write audit rows too
         DELETE FROM branches WHERE name IN ('ZZ748C b', 'ZZ748C r', 'ZZ748C x');
         UPDATE organizations SET marketplace_booking_enabled = '$FLAGS_MBE'::boolean, multi_service_bookings = '$FLAGS_MSB'::boolean
         WHERE id = (SELECT org_id FROM users WHERE email = 'admin@smoke.test');" >/dev/null \
    || { echo "CLEANUP FAILED: remove ZZ748C rows and restore the smoke org's two booking flags by hand"; return 1; }
}
# a failed check keeps its own exit code; a failed cleanup turns a pass into a failure
trap 'rc=$?; cleanup || rc=1; rm -rf "$TMP"; exit $rc' EXIT
$P <<SQL
DO \$\$ DECLARE v_org uuid; v_br uuid; BEGIN
  SELECT org_id INTO v_org FROM users WHERE email = 'admin@smoke.test';
  UPDATE organizations SET marketplace_booking_enabled = true, multi_service_bookings = true WHERE id = v_org;
  INSERT INTO branches (id, org_id, name, advance_booking_days) VALUES (gen_random_uuid(), v_org, 'ZZ748C b', 365) RETURNING id INTO v_br;
  INSERT INTO rooms (branch_id, name, capacity) SELECT v_br, 'ZZ748C room ' || g, 1 FROM generate_series(1, 6) g;
  INSERT INTO therapists (org_id, branch_id, name, gender, show_online) SELECT v_org, v_br, 'ZZ748C t' || g, 'Female', true FROM generate_series(1, 4) g;
  INSERT INTO services (org_id, name, duration_minutes, price_npr) VALUES (v_org, 'ZZ748C A', 60, 1000), (v_org, 'ZZ748C B', 30, 800);
END \$\$;
SQL
read -r SLUG BR SA SB <<<"$($P -F' ' -c "select o.slug, b.id, (select id from services where name='ZZ748C A'), (select id from services where name='ZZ748C B') from branches b join organizations o on o.id=b.org_id where b.name='ZZ748C b'")"
CALL="select public.public_create_visit('$SLUG','$BR','$D','10:00','[{\"service_id\":\"$SA\"},{\"service_id\":\"$SB\"}]'::jsonb,'{\"full_name\":\"ZZ748C guest\",\"phone\":\"9800074777\",\"email\":\"zz748c@example.com\",\"gender\":\"Female\"}'::jsonb,NULL,NULL,'$KEY')"
# two sessions, same key, started together as service_role
( $P -c "set role service_role; $CALL" > "$TMP/ac6.1" ) & ( $P -c "set role service_role; $CALL" > "$TMP/ac6.2" ) & wait
V1=$(jq -r .visit_id "$TMP/ac6.1"); V2=$(jq -r .visit_id "$TMP/ac6.2")
[ "$V1" != "null" ] && [ "$V1" = "$V2" ] || { echo "FAIL: two calls, different visits: $V1 vs $V2"; cat "$TMP/ac6.1" "$TMP/ac6.2"; exit 1; }
N=$($P -c "select count(*) from bookings where customer_name like 'ZZ748C%'"); [ "$N" = "2" ] || { echo "FAIL: expected 2 booking rows, found $N"; exit 1; }
NV=$($P -c "select count(distinct visit_id) from bookings where customer_name like 'ZZ748C%'"); [ "$NV" = "1" ] || { echo "FAIL: expected 1 visit, found $NV"; exit 1; }
# AC8: anon / authenticated hold no EXECUTE on public_create_visit. (NOT tested by calling it: on the local image supabase/postgres 17.6.1.111 ANY call that ends in
# "permission denied for function" segfaults the server, e.g. `set role anon; select f()` on a revoked function. Reported to the lead; use the privilege tables instead.)
for R in anon authenticated; do
  [ "$($P -c "select has_function_privilege('$R', 'public.public_create_visit(text,uuid,date,time without time zone,jsonb,jsonb,text,text,uuid)', 'EXECUTE')")" = "f" ] || { echo "FAIL: $R can execute public_create_visit"; exit 1; }
done
Q=$($P -c "set role anon; select public.public_quote_visit('$SLUG','$BR','$D','10:00','[{\"service_id\":\"$SA\"}]'::jsonb)" | jq -r .success)
[ "$Q" = "true" ] || { echo "FAIL: anon quote"; exit 1; }
# F6 (CodeRabbit, PR #632): a desk booking racing a visit. One person, two rooms. The desk inserts an unassigned 14:00 booking (created_by set) and holds its
# transaction open; meanwhile a visit asks for Any at 14:00. The visit must wait for the desk and then refuse (one person, two bookings). Before the fix the
# desk row took no lock, the visit did not see it, and both committed.
$P <<SQL
DO \$\$ DECLARE v_org uuid; v_br uuid; BEGIN
  SELECT org_id INTO v_org FROM users WHERE email = 'admin@smoke.test';
  INSERT INTO branches (id, org_id, name, advance_booking_days) VALUES (gen_random_uuid(), v_org, 'ZZ748C r', 365) RETURNING id INTO v_br;
  INSERT INTO rooms (branch_id, name, capacity) SELECT v_br, 'ZZ748C rroom ' || g, 1 FROM generate_series(1, 2) g;
  INSERT INTO therapists (org_id, branch_id, name, gender, show_online) VALUES (v_org, v_br, 'ZZ748C r1', 'Female', true);
END \$\$;
SQL
read -r RBR ADMIN_ID <<<"$($P -F' ' -c "select b.id, (select id from users where email='admin@smoke.test') from branches b where b.name='ZZ748C r'")"
DESK="BEGIN; INSERT INTO bookings (branch_id, service_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, status, base_amount, final_amount, created_by)
      VALUES ('$RBR', '$SA', 'ZZ748C desk', '9800074778', '$D', '14:00', '15:00', ('$D'::date + time '14:00') AT TIME ZONE 'Asia/Kathmandu', ('$D'::date + time '15:00') AT TIME ZONE 'Asia/Kathmandu', 'Confirmed', 1000, 1000, '$ADMIN_ID');
      SELECT pg_sleep(4); COMMIT;"
VISIT="set role service_role; select public.public_create_visit('$SLUG','$RBR','$D','14:00','[{\"service_id\":\"$SA\"}]'::jsonb,'{\"full_name\":\"ZZ748C race\",\"phone\":\"9800074779\",\"email\":\"zz748r@example.com\",\"gender\":\"Female\"}'::jsonb,NULL,NULL,'$(uuidgen | tr 'A-Z' 'a-z')')"
F6OUT="$TMP/f6"
( $P -c "$DESK" >/dev/null ) & DPID=$!
sleep 1.5                                                   # the desk row is inserted, not committed
T0=$(date +%s); $P -c "$VISIT" > "$F6OUT"; T1=$(date +%s)
wait $DPID
NR=$($P -c "select count(*) from bookings where branch_id = '$RBR' and status not in ('Cancelled','No Show')")
F6CODE=$(jq -r '.error_code // "success"' "$F6OUT")
if [ "$NR" = "1" ] && [ "$F6CODE" = "ANY_CAPACITY_FULL" ]; then
  echo "F6 PASS: the visit waited $((T1 - T0))s for the desk transaction, then refused ($F6CODE); 1 booking at 14:00 for 1 person"
else
  echo "F6 FAIL: visit answered $F6CODE after $((T1 - T0))s; $NR bookings at 14:00 for 1 person (expected the visit refused, 1 booking)"; exit 1
fi
# Lock order (QE deadlock): a desk insert and a visit on the same branch-day, started within ~30 ms of each other, in BOTH orders, RUNS times each.
# Before the _01_ rename a desk insert took booking_number:<date> then online:<branch>:<date>, a visit online then booking_number -> "deadlock detected".
# Two cases: an unassigned desk row vs a visit with one Any row; a desk row named for the one person vs a visit [that person named, Any]. Each run uses its own
# day. Expect 0 deadlocks, and in the named case the one person never holds two overlapping active bookings.
RUNS=${RUNS:-40}
$P <<SQL
DO \$\$ DECLARE v_org uuid; v_br uuid; BEGIN
  SELECT org_id INTO v_org FROM users WHERE email = 'admin@smoke.test';
  INSERT INTO branches (id, org_id, name, advance_booking_days) VALUES (gen_random_uuid(), v_org, 'ZZ748C x', 365) RETURNING id INTO v_br;
  INSERT INTO rooms (branch_id, name, capacity) SELECT v_br, 'ZZ748C xroom ' || g, 1 FROM generate_series(1, 4) g;
  INSERT INTO therapists (org_id, branch_id, name, gender, show_online) VALUES (v_org, v_br, 'ZZ748C x1', 'Female', true);
END \$\$;
SQL
read -r XBR XT <<<"$($P -F' ' -c "select b.id, (select id from therapists where name='ZZ748C x1') from branches b where b.name='ZZ748C x'")"
RACE="$TMP/race"; mkdir "$RACE"; DEAD_TOTAL=0; DOUBLE_TOTAL=0; SUMMARY=""
race() {  # $1 case (unassigned|named)  $2 order (desk|visit) = which starts first
  local dl=0 dbl=0 both=0 i day desk visit t1 t2 DO
  for i in $(seq 1 "$RUNS"); do
    case "$1-$2" in unassigned-desk) DO=30;; unassigned-visit) DO=80;; named-desk) DO=130;; named-visit) DO=180;; esac
    day=$($P -c "select (current_date + $DO + $i)::text")
    if [ "$1" = named ]; then
      desk_t="'$XT'"; vrows="[{\"service_id\":\"$SA\",\"therapist_id\":\"$XT\"},{\"service_id\":\"$SB\"}]"
    else
      desk_t="NULL"; vrows="[{\"service_id\":\"$SA\"}]"
    fi
    desk="INSERT INTO bookings (branch_id, service_id, therapist_id, customer_name, customer_phone, date, start_time, end_time, start_datetime, end_datetime, status, base_amount, final_amount, created_by)
          VALUES ('$XBR', '$SA', $desk_t, 'ZZ748C xdesk', '9800074780', '$day', '14:00', '15:00', ('$day'::date + time '14:00') AT TIME ZONE 'Asia/Kathmandu', ('$day'::date + time '15:00') AT TIME ZONE 'Asia/Kathmandu', 'Confirmed', 1000, 1000, '$ADMIN_ID')"
    visit="set role service_role; select public.public_create_visit('$SLUG','$XBR','$day','14:00','$vrows'::jsonb,'{\"full_name\":\"ZZ748C xvisit\",\"phone\":\"9800074781\",\"email\":\"zz748x@example.com\",\"gender\":\"Female\"}'::jsonb,NULL,NULL,'$(uuidgen | tr 'A-Z' 'a-z')')"
    t1=$desk; t2=$visit; [ "$2" = visit ] && { t1=$visit; t2=$desk; }
    ( $P -c "$t1" > "$RACE/a" 2>&1 || true ) & ( sleep "0.0$((RANDOM % 3))"; $P -c "$t2" > "$RACE/b" 2>&1 || true ) & wait
    grep -qi 'deadlock' "$RACE/a" "$RACE/b" && dl=$((dl + 1))
    [ "$($P -c "select count(*) from bookings where branch_id='$XBR' and date='$day' and customer_name='ZZ748C xdesk'")" = 1 ] \
      && grep -q '"success": true' "$RACE/a" "$RACE/b" && both=$((both + 1))
    # the one person: two overlapping active bookings that day (named on the row or through booking_therapists) = a double booking
    [ "$($P -c "with p as (select b.id, b.start_datetime s, b.end_datetime e from bookings b where b.branch_id='$XBR' and b.date='$day' and b.status not in ('Cancelled','No Show')
                  and (b.therapist_id='$XT' or exists (select 1 from booking_therapists bt where bt.booking_id=b.id and bt.therapist_id='$XT')))
                select count(*) from p a join p c on a.id < c.id and a.s < c.e and c.s < a.e")" = 0 ] || dbl=$((dbl + 1))
  done
  DEAD_TOTAL=$((DEAD_TOTAL + dl)); DOUBLE_TOTAL=$((DOUBLE_TOTAL + dbl))
  SUMMARY="$SUMMARY
  $1 desk vs visit, $2 first: $RUNS runs, $dl deadlocks, $dbl double bookings ($both runs where both committed)"
}
race unassigned desk; race unassigned visit; race named desk; race named visit
echo "LOCK ORDER:$SUMMARY"
[ "$DEAD_TOTAL" = 0 ] && [ "$DOUBLE_TOTAL" = 0 ] || { echo "FAIL: $DEAD_TOTAL deadlocks, $DOUBLE_TOTAL double bookings"; exit 1; }
trap - EXIT                                                 # the pass line only after a clean cleanup
cleanup || { rm -rf "$TMP"; exit 1; }
rm -rf "$TMP"
echo "748 concurrent PASSED (one visit $V1, 2 rows, no anon/authenticated EXECUTE, anon quote works)"
