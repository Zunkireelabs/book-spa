#!/usr/bin/env bash
# ZNLY-748 AC6 (concurrent) + AC8 (a real anon / authenticated call). Needs COMMITTED rows, so it builds a ZZ748C branch in the local smoke org and removes it again.
# Usage: PGURL=postgresql://postgres:postgres@127.0.0.1:56422/postgres bash supabase/tests/znly-748-concurrent.sh   -> prints "748 concurrent PASSED"
set -euo pipefail
: "${PGURL:?set PGURL to the LOCAL database url}"
case "$PGURL" in *127.0.0.1*|*localhost*) ;; *) echo "refusing: PGURL is not local"; exit 2;; esac
P="psql $PGURL -v ON_ERROR_STOP=1 -At -q"
D=$($P -c "select (current_date + 20)::text")
KEY=$(uuidgen | tr 'A-Z' 'a-z')
cleanup() {
  $P -c "SET zenly.change_reason='ZZ748C cleanup';
         DELETE FROM bookings WHERE customer_name LIKE 'ZZ748C%';
         DELETE FROM customers WHERE full_name LIKE 'ZZ748C%';
         DELETE FROM rooms WHERE name LIKE 'ZZ748C%'; DELETE FROM therapists WHERE name LIKE 'ZZ748C%';
         DELETE FROM services WHERE name LIKE 'ZZ748C%';
         DELETE FROM audit_logs WHERE branch_id IN (SELECT id FROM branches WHERE name IN ('ZZ748C b', 'ZZ748C r')); -- last: the deletes above write audit rows too
         DELETE FROM branches WHERE name IN ('ZZ748C b', 'ZZ748C r');" >/dev/null || echo "CLEANUP FAILED: remove ZZ748C rows by hand"
}
trap cleanup EXIT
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
( $P -c "set role service_role; $CALL" > /tmp/zz748c.1 ) & ( $P -c "set role service_role; $CALL" > /tmp/zz748c.2 ) & wait
V1=$(jq -r .visit_id /tmp/zz748c.1); V2=$(jq -r .visit_id /tmp/zz748c.2)
[ "$V1" != "null" ] && [ "$V1" = "$V2" ] || { echo "FAIL: two calls, different visits: $V1 vs $V2"; cat /tmp/zz748c.1 /tmp/zz748c.2; exit 1; }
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
F6OUT=$(mktemp)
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
echo "748 concurrent PASSED (one visit $V1, 2 rows, no anon/authenticated EXECUTE, anon quote works)"
