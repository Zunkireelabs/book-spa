#!/usr/bin/env bash
# ZNLY-793: the two-session cases of the customer move (marketplace_reschedule_booking). Needs COMMITTED rows, so it builds a ZZ793C studio in a LOCAL scratch database and removes it again.
# Usage: PGURL=postgresql://postgres:postgres@127.0.0.1:56793/postgres bash supabase/tests/znly-793-concurrent.sh   -> prints "793 concurrent PASSED"
# Cases: (1) two different keys at once on one booking: one wins, the loser gets 40001 and on retry is legitimately move 2; never more than 2 customer moves, one open row.
#        (2) one key twice at once: one booking number comes out, one request row. (3) two customers moving into one person's one slot: one TIME_GONE. (4) a desk insert holding the person's slot while a move
#        asks for it: the move waits for the day lock, then TIME_GONE. (5) Any with branch capacity 1: two customers into one slot, one wins. (6) opposite cross-day moves, 40 rounds: no deadlock (40P01). (7) the same against a STAFF reschedule of the same two days.
set -euo pipefail
: "${PGURL:?set PGURL to the LOCAL database url}"
P="psql $PGURL -v ON_ERROR_STOP=1 -At -q"
CONN=$($P -c '\conninfo') || { echo "refusing: cannot connect"; exit 2; }
SERVER=$(printf '%s\n' "$CONN" | awk -F'|' '$1 == "Host Address" { a = $2 } $1 == "Host" { h = $2 } END { print (a != "" ? a : h) }')
case "$SERVER" in 127.0.0.1|::1) ;; *) echo "refusing: psql connected to '$SERVER', not a loopback address"; exit 2;; esac
[ "$($P -c "select to_regprocedure('public.marketplace_reschedule_booking(text,text,text,uuid,date,time without time zone,uuid,numeric,text[],timestamptz)') is not null")" = t ] || { echo "refusing: migration 527 is not applied here"; exit 2; }
TMP=$(mktemp -d)
ORG=79399000-0000-0000-0000-00000000000a; BR=79399000-0000-0000-0000-0000000000a1; RM=79399000-0000-0000-0000-0000000e00a1; SV=79399000-0000-0000-0000-0000000f00a1
T1=79399000-0000-0000-0000-000000000001; T2=79399000-0000-0000-0000-000000000002; MGR=79399000-0000-0000-0000-000000000102
cleanup() {
  $P -c "SET zenly.change_reason='ZZ793C cleanup';
         DELETE FROM marketplace_reschedule_requests WHERE visit_key IN (SELECT COALESCE(visit_id, id) FROM bookings WHERE branch_id = '$BR') OR old_booking_ids && ARRAY(SELECT id FROM bookings WHERE branch_id = '$BR');
         DELETE FROM notifications WHERE user_id = '$MGR';
         DELETE FROM bookings WHERE branch_id = '$BR';
         DELETE FROM customers WHERE org_id = '$ORG';
         DELETE FROM audit_logs WHERE branch_id = '$BR' OR changed_by = '$MGR';   -- the staff moves of case (7) log the manager
         DELETE FROM user_branches WHERE user_id = '$MGR'; DELETE FROM users WHERE id = '$MGR'; DELETE FROM auth.users WHERE id = '$MGR';
         DELETE FROM rooms WHERE branch_id = '$BR'; DELETE FROM therapists WHERE branch_id = '$BR'; DELETE FROM services WHERE org_id = '$ORG';
         DELETE FROM audit_logs WHERE branch_id = '$BR';   -- last: the deletes above write audit rows too
         DELETE FROM branches WHERE id = '$BR'; DELETE FROM organizations WHERE id = '$ORG';" >/dev/null \
    || { echo "CLEANUP FAILED: remove the ZZ793C org $ORG and its rows by hand"; return 1; }
}
trap 'rc=$?; cleanup || rc=1; rm -rf "$TMP"; exit $rc' EXIT
cleanup >/dev/null 2>&1 || true
$P <<SQL
SET zenly.change_reason='ZZ793C setup';
INSERT INTO organizations (id, name, code, slug, settings, marketplace_booking_enabled, require_customer_phone) VALUES ('$ORG', 'ZZ793C', 'ZZ793C', 'zz793c', '{"customer_reschedule_enabled": true, "customer_reschedule_cutoff_hours": 0}', true, false);
INSERT INTO branches (id, name, org_id, is_active, open_time, close_time, advance_booking_days) VALUES ('$BR', 'ZZ793C b', '$ORG', true, '06:00', '23:00', 365);
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES ('$RM', '$BR', 'ZZ793C room', 50, true);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type) VALUES ('$SV', 'ZZ793C Cut', 60, 1000, '$ORG', 'fixed');
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff, show_online) VALUES
  ('$T1', '$BR', 'ZZ793C Asha', 'Female', '$ORG', true, true, true), ('$T2', '$BR', 'ZZ793C Bina', 'Female', '$ORG', true, true, true);
INSERT INTO auth.users (id, email) VALUES ('$MGR', 'zz793c-mgr@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active) VALUES ('$MGR', 'zz793c-mgr@example.test', 'ZZ Manager', 'manager', '$BR', '$ORG', 'email', 'all', true);
INSERT INTO user_branches (user_id, branch_id) VALUES ('$MGR', '$BR');
SQL
D() { $P -c "select (now() at time zone 'Asia/Kathmandu')::date + $1"; }
# mk <n> <day offset> <time> <email> <therapist or NULL> <created_by: NULL or manager> -> prints the booking number
mk() { $P -c "SET zenly.change_reason='ZZ793C';
  INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_email, customer_phone, date, start_time, status, base_amount, discount_amount, created_by, booking_source)
  VALUES ('79399000-0000-0000-0000-0000000b$(printf %04d "$1")', '$BR', '$RM', '$SV', $5, 'ZZ793C guest $1', '$4', '98000999$(printf %02d "$1")', '$(D "$2")', '$3', 'Confirmed', 1000, 0, $6, CASE WHEN $6 IS NULL THEN 'marketplace' END)
  RETURNING booking_number" | head -1; }
mv() { # <number> <email> <key> <day offset> <time> <therapist or NULL>  -> prints the jsonb answer, or ERROR:<sqlstate>
  psql $PGURL -At -q -c "set role service_role; select public.marketplace_reschedule_booking('zz793c', '$1', '$2', '$3', '$(D "$4")', '$5', $6, 1000, NULL, NULL)" 2>&1 | tr '\n' ' ' \
    | sed -E 's/.*(serialization|could not serialize|deadlock detected).*/ERROR:\1/' || true; }
code() { jq -r '.error_code // (if .success then "OK" else "?" end)' 2>/dev/null <<<"$1" || echo "$1"; }
K() { uuidgen | tr 'A-Z' 'a-z'; }
fail() { echo "FAIL: $*"; exit 1; }

# (1) two different keys at once on one booking
N1=$(mk 1 40 10:00 a1@zz793c.test "'$T1'" NULL)
( mv "$N1" a1@zz793c.test "$(K)" 41 10:00 "'$T1'" > "$TMP/c1.1" ) & ( mv "$N1" a1@zz793c.test "$(K)" 42 10:00 "'$T1'" > "$TMP/c1.2" ) & wait
OK=0; RETRY=0
for f in "$TMP/c1.1" "$TMP/c1.2"; do r=$(cat "$f"); case "$r" in *ERROR:*) RETRY=$((RETRY+1));; *) [ "$(code "$r")" = OK ] && OK=$((OK+1));; esac; done
[ "$OK" = 1 ] && [ "$RETRY" = 1 ] || { cat "$TMP/c1.1" "$TMP/c1.2"; fail "(1) want one winner and one 40001, got ok=$OK retry=$RETRY"; }
R=$(mv "$N1" a1@zz793c.test "$(K)" 43 10:00 "'$T1'"); [ "$(code "$R")" = OK ] || fail "(1) the loser's retry should be move 2: $R"
[ "$(jq -r '.moves_left' <<<"$R")" = 0 ] || fail "(1) moves_left after two moves"
R=$(mv "$N1" a1@zz793c.test "$(K)" 44 10:00 "'$T1'"); [ "$(code "$R")" = MOVE_LIMIT ] || fail "(1) a third move must be MOVE_LIMIT: $R"
[ "$($P -c "select count(*) from bookings where branch_id='$BR' and customer_email='a1@zz793c.test' and status='Confirmed'")" = 1 ] || fail "(1) exactly one open row"
[ "$($P -c "select count(*) from marketplace_reschedule_requests r where visit_key = (select visit_id from bookings where branch_id='$BR' and customer_email='a1@zz793c.test' and status='Confirmed')")" = 2 ] || fail "(1) two request rows under the one live visit key"

# (2) one key twice at once: one booking number, one request row
N2=$(mk 2 50 10:00 a2@zz793c.test "'$T1'" NULL); KEY=$(K)
( mv "$N2" a2@zz793c.test "$KEY" 51 10:00 "'$T1'" > "$TMP/c2.1" ) & ( mv "$N2" a2@zz793c.test "$KEY" 51 10:00 "'$T1'" > "$TMP/c2.2" ) & wait
for f in "$TMP/c2.1" "$TMP/c2.2"; do r=$(cat "$f"); case "$r" in *ERROR:*) r=$(mv "$N2" a2@zz793c.test "$KEY" 51 10:00 "'$T1'");; esac; echo "$r" > "$f"; done
[ "$(jq -r .booking_number "$TMP/c2.1")" = "$(jq -r .booking_number "$TMP/c2.2")" ] && [ "$(jq -r .booking_number "$TMP/c2.1")" != null ] || { cat "$TMP/c2.1" "$TMP/c2.2"; fail "(2) both answers must carry the same new booking number"; }
[ "$($P -c "select count(*) from marketplace_reschedule_requests where idempotency_key = '$KEY'")" = 1 ] || fail "(2) one request row"

# (3) two customers into one person's one slot
N3=$(mk 3 60 10:00 a3@zz793c.test "'$T2'" NULL); N4=$(mk 4 60 12:00 a4@zz793c.test "'$T2'" NULL)
( mv "$N3" a3@zz793c.test "$(K)" 61 15:00 "'$T2'" > "$TMP/c3.1" ) & ( mv "$N4" a4@zz793c.test "$(K)" 61 15:00 "'$T2'" > "$TMP/c3.2" ) & wait
C1=$(code "$(cat "$TMP/c3.1")"); C2=$(code "$(cat "$TMP/c3.2")")
{ [ "$C1" = OK ] && [ "$C2" = TIME_GONE ]; } || { [ "$C1" = TIME_GONE ] && [ "$C2" = OK ]; } || fail "(3) want one OK and one TIME_GONE, got $C1 / $C2"
[ "$($P -c "select count(*) from bookings where branch_id='$BR' and therapist_id='$T2' and date='$(D 61)' and status='Confirmed'")" = 1 ] || fail "(3) the slot holds exactly one booking"

# (4) a desk insert holds the slot (and the day lock) while a move asks for it: the move waits, then TIME_GONE
N5=$(mk 5 70 10:00 a5@zz793c.test "'$T1'" NULL)
( $P -c "SET zenly.change_reason='ZZ793C'; BEGIN; INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_email, customer_phone, date, start_time, status, base_amount, discount_amount, created_by)
          VALUES ('79399000-0000-0000-0000-0000000b0099', '$BR', '$RM', '$SV', '$T1', 'ZZ793C desk', 'desk@zz793c.test', '9800099999', '$(D 71)', '14:00', 'Confirmed', 1000, 0, '$MGR'); select pg_sleep(2); COMMIT;" > /dev/null ) &
sleep 0.7; S0=$(date +%s); R=$(mv "$N5" a5@zz793c.test "$(K)" 71 14:00 "'$T1'"); S1=$(date +%s); wait
[ "$(code "$R")" = TIME_GONE ] || fail "(4) want TIME_GONE after the desk commits, got $R"
[ $((S1 - S0)) -ge 1 ] || fail "(4) the move should have waited for the desk's day lock (took $((S1 - S0)) s)"

# (5) Any, branch capacity 1: two customers into one slot
$P -c "UPDATE branches SET online_booking_capacity = 1 WHERE id = '$BR'" >/dev/null
N6=$(mk 6 80 10:00 a6@zz793c.test NULL NULL); N7=$(mk 7 81 10:00 a7@zz793c.test NULL NULL)
( mv "$N6" a6@zz793c.test "$(K)" 82 16:00 NULL > "$TMP/c5.1" ) & ( mv "$N7" a7@zz793c.test "$(K)" 82 16:00 NULL > "$TMP/c5.2" ) & wait
C1=$(code "$(cat "$TMP/c5.1")"); C2=$(code "$(cat "$TMP/c5.2")")
{ [ "$C1" = OK ] && [ "$C2" = TIME_GONE ]; } || { [ "$C1" = TIME_GONE ] && [ "$C2" = OK ]; } || fail "(5) Any capacity 1: want one OK and one TIME_GONE, got $C1 / $C2"
[ "$($P -c "select count(*) from bookings where branch_id='$BR' and therapist_id is null and date='$(D 82)' and status='Confirmed'")" = 1 ] || fail "(5) one unassigned booking in the slot"
$P -c "UPDATE branches SET online_booking_capacity = NULL WHERE id = '$BR'" >/dev/null

# (6) opposite cross-day moves, 40 rounds: day A -> day B and day B -> day A at once. No deadlock, ever.
DEAD=0
for i in $(seq 1 40); do
  NA=$(mk $((100 + i * 2)) 90 10:00 "x$i@zz793c.test" "'$T1'" NULL); NB=$(mk $((101 + i * 2)) 91 11:00 "y$i@zz793c.test" "'$T2'" NULL)
  ( mv "$NA" "x$i@zz793c.test" "$(K)" 91 13:00 "'$T1'" > "$TMP/d.1" ) & ( mv "$NB" "y$i@zz793c.test" "$(K)" 90 13:00 "'$T2'" > "$TMP/d.2" ) & wait
  grep -qi "deadlock" "$TMP/d.1" "$TMP/d.2" && DEAD=$((DEAD+1))
  for f in "$TMP/d.1" "$TMP/d.2"; do r=$(cat "$f"); case "$r" in *ERROR:serialization*|*ERROR:could*) ;; *) [ "$(code "$r")" = OK ] || fail "(6) round $i: $r";; esac; done
  # day 90 and 91 are re-used: put the two rows back out of the way
  $P -c "SET zenly.change_reason='ZZ793C'; UPDATE bookings SET status = 'Cancelled' WHERE branch_id = '$BR' AND (customer_email LIKE 'x$i@%' OR customer_email LIKE 'y$i@%')" >/dev/null
done
[ "$DEAD" = 0 ] || fail "(6) $DEAD deadlocks in 40 rounds"

# (7) a staff desk move (reschedule_booking as the manager, through _bookings_day_lock) against a customer move over the same two days, opposite directions
staff() { # <booking number> <day offset> <time> <therapist> -> answer or ERROR
  psql $PGURL -At -q -c "set role authenticated; select set_config('request.jwt.claims', '{\"sub\":\"$MGR\",\"role\":\"authenticated\"}', false);
     select public.reschedule_booking((select id from bookings where booking_number = '$1'), '$(D "$2")', '$3', '$4', NULL, 'ZZ793C staff move')" 2>&1 | tr '\n' ' ' | sed -E 's/.*(deadlock detected).*/ERROR:deadlock/' || true; }
for i in $(seq 1 40); do
  NA=$(mk $((300 + i * 2)) 95 10:00 "p$i@zz793c.test" "'$T1'" "'$MGR'"); NB=$(mk $((301 + i * 2)) 96 11:00 "q$i@zz793c.test" "'$T2'" NULL)
  ( staff "$NA" 96 13:00 "$T1" > "$TMP/e.1" ) & ( mv "$NB" "q$i@zz793c.test" "$(K)" 95 13:00 "'$T2'" > "$TMP/e.2" ) & wait
  grep -qi "deadlock" "$TMP/e.1" "$TMP/e.2" && fail "(7) round $i: deadlock between a staff move and a customer move: $(cat "$TMP/e.1" "$TMP/e.2")"
  $P -c "SET zenly.change_reason='ZZ793C'; UPDATE bookings SET status = 'Cancelled' WHERE branch_id = '$BR' AND (customer_email LIKE 'p$i@%' OR customer_email LIKE 'q$i@%')" >/dev/null
done
echo "793 concurrent PASSED"
