#!/usr/bin/env bash
# ZNLY-801 (migration 528): day locks in ONE order. Two sessions at once over the same two days: a STAFF reschedule (reschedule_booking) against a customer's move (marketplace_reschedule_booking) or
# against another staff move in the OPPOSITE direction. Needs COMMITTED rows, so it builds a ZZ801 studio in a LOCAL scratch database and removes it again.
# Usage: PGURL=postgresql://postgres:postgres@127.0.0.1:57802/postgres bash supabase/tests/znly-801-concurrent.sh   -> prints "801 concurrent PASSED"
#   ALLOW_DEADLOCKS=1 only counts the deadlocks instead of failing on them (the BEFORE-528 evidence run on a database without migration 528).
#   ROUNDS=30 (per case and per start order).
# I1 no deadlock: staff move to an EARLIER day / to a LATER day / inside ONE day, each against a customer's move across the same two days; staff vs staff in opposite directions; both start orders.
#    Every outcome is a designed one (moved, or refused with TIME_GONE / the customer's RETRY (40001, 23505)); afterwards nobody has two overlapping steps, no combo is half moved, a visit has one open row,
#    and a moved booking keeps its people, room and offsets (step 1 at the time, step 2 thirty minutes later).
# I3 no lock before a refusal: while another session holds the day lock, a staff move of a PAID booking is refused at once (it takes no day lock first).
# lock_timeout: migration 528's SET LOCAL lock_timeout = '5s' is migration-scope: a staff move that has to wait for a day lock waits as long as the holder holds it (7 s here), and then moves.
set -euo pipefail
: "${PGURL:?set PGURL to the LOCAL database url}"
ROUNDS="${ROUNDS:-30}"
P="psql $PGURL -v ON_ERROR_STOP=1 -At -q"
CONN=$($P -c '\conninfo') || { echo "refusing: cannot connect"; exit 2; }
SERVER=$(printf '%s\n' "$CONN" | awk -F'|' '$1 == "Host Address" { a = $2 } $1 == "Host" { h = $2 } END { print (a != "" ? a : h) }')
case "$SERVER" in 127.0.0.1|::1) ;; *) echo "refusing: psql connected to '$SERVER', not a loopback address"; exit 2;; esac
[ "$($P -c "select to_regprocedure('public.marketplace_reschedule_booking(text,text,text,uuid,date,time without time zone,uuid,numeric,text[],timestamptz)') is not null")" = t ] || { echo "refusing: migration 527 is not applied here"; exit 2; }
HAS528=$($P -c "select to_regprocedure('public._take_day_locks(uuid,date,date)') is not null")
[ "$HAS528" = t ] || [ "${ALLOW_DEADLOCKS:-0}" = 1 ] || { echo "refusing: migration 528 is not applied here (set ALLOW_DEADLOCKS=1 to measure the deadlocks without it)"; exit 2; }
TMP=$(mktemp -d)
ORG=80100000-0000-0000-0000-00000000000a; BR=80100000-0000-0000-0000-0000000000a1; RM=80100000-0000-0000-0000-0000000e00a1
S1=80100000-0000-0000-0000-0000000f0001; S2=80100000-0000-0000-0000-0000000f0002; CB=80100000-0000-0000-0000-0000000f00c1
T1=80100000-0000-0000-0000-000000000001; T2=80100000-0000-0000-0000-000000000002; MGR=80100000-0000-0000-0000-000000000102
cleanup() {
  $P -c "SET zenly.change_reason='ZZ801 cleanup';
         DELETE FROM marketplace_reschedule_requests WHERE visit_key IN (SELECT COALESCE(visit_id, id) FROM bookings WHERE branch_id = '$BR') OR old_booking_ids && ARRAY(SELECT id FROM bookings WHERE branch_id = '$BR');
         DELETE FROM notifications WHERE user_id = '$MGR';
         DELETE FROM booking_combo_items WHERE booking_id IN (SELECT id FROM bookings WHERE branch_id = '$BR');
         DELETE FROM bookings WHERE branch_id = '$BR';
         DELETE FROM customers WHERE org_id = '$ORG';
         DELETE FROM audit_logs WHERE branch_id = '$BR' OR changed_by = '$MGR';
         DELETE FROM user_branches WHERE user_id = '$MGR'; DELETE FROM users WHERE id = '$MGR'; DELETE FROM auth.users WHERE id = '$MGR';
         DELETE FROM combo_package_components WHERE combo_service_id = '$CB';
         DELETE FROM rooms WHERE branch_id = '$BR'; DELETE FROM therapists WHERE branch_id = '$BR'; DELETE FROM services WHERE org_id = '$ORG';
         DELETE FROM audit_logs WHERE branch_id = '$BR';
         DELETE FROM branches WHERE id = '$BR'; DELETE FROM organizations WHERE id = '$ORG';" >/dev/null \
    || { echo "CLEANUP FAILED: remove the ZZ801 org $ORG and its rows by hand"; return 1; }
}
trap 'rc=$?; cleanup || rc=1; rm -rf "$TMP"; exit $rc' EXIT
cleanup >/dev/null 2>&1 || true
$P <<SQL
SET zenly.change_reason='ZZ801 setup';
INSERT INTO organizations (id, name, code, slug, settings, marketplace_booking_enabled, require_customer_phone, allow_staff_overlap, enforce_staff_availability) VALUES ('$ORG', 'ZZ801', 'ZZ801', 'zz801', '{"customer_reschedule_enabled": true, "customer_reschedule_cutoff_hours": 0}', true, false, false, false);
INSERT INTO branches (id, name, org_id, is_active, open_time, close_time, advance_booking_days) VALUES ('$BR', 'ZZ801 b', '$ORG', true, '06:00', '23:00', 365);
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES ('$RM', '$BR', 'ZZ801 room', 50, true);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type, is_combo) VALUES ('$S1', 'ZZ801 a', 30, 1000, '$ORG', 'fixed', false), ('$S2', 'ZZ801 b', 30, 1000, '$ORG', 'fixed', false), ('$CB', 'ZZ801 combo', 60, 100, '$ORG', 'fixed', true);
INSERT INTO combo_package_components (combo_service_id, service_id, display_order) VALUES ('$CB', '$S1', 0), ('$CB', '$S2', 1);
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff, show_online) VALUES
  ('$T1', '$BR', 'ZZ801 Asha', 'Female', '$ORG', true, true, true), ('$T2', '$BR', 'ZZ801 Bina', 'Female', '$ORG', true, true, true);
INSERT INTO auth.users (id, email) VALUES ('$MGR', 'zz801-mgr@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active) VALUES ('$MGR', 'zz801-mgr@example.test', 'ZZ Manager', 'manager', '$BR', '$ORG', 'email', 'all', true);
INSERT INTO user_branches (user_id, branch_id) VALUES ('$MGR', '$BR');
SQL
D() { $P -c "select (now() at time zone 'Asia/Kathmandu')::date + $1"; }
D1=$(D 70); D2=$(D 71); D3=$(D 72)    # the two days every pair moves across: D1 sorts before D2
# mkc <n> <day> <email> -> the booking number. A customer's combo booking: step 1 Asha at 10:00-10:30, step 2 Bina 10:30-11:00, Confirmed.
mkc() { $P -c "SET zenly.change_reason='ZZ801';
  INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_email, customer_phone, date, start_time, status, base_amount, discount_amount, created_by, booking_source)
  VALUES ('80100000-0000-0000-0000-0000000b$(printf %04d "$1")', '$BR', '$RM', '$CB', '$T1', 'ZZ801 guest $1', '$3', '98000801$(printf %02d $(($1 % 100)))', '$2', '10:00', 'Pending', 2000, 0, NULL, 'marketplace');
  INSERT INTO booking_combo_items (booking_id, service_id, therapist_id, room_id, display_order, date, start_time, end_time, commission_weight, base_share_amount) VALUES
    ('80100000-0000-0000-0000-0000000b$(printf %04d "$1")', '$S1', '$T1', '$RM', 0, '$2', '10:00', '10:30', 1, 1000),
    ('80100000-0000-0000-0000-0000000b$(printf %04d "$1")', '$S2', '$T2', '$RM', 1, '$2', '10:30', '11:00', 1, 1000);
  UPDATE bookings SET status = 'Confirmed' WHERE id = '80100000-0000-0000-0000-0000000b$(printf %04d "$1")';
  SELECT booking_number FROM bookings WHERE id = '80100000-0000-0000-0000-0000000b$(printf %04d "$1")'" | tail -1; }
# the open row of the visit of booking number $1: its id
cur() { $P -c "WITH RECURSIVE c AS (SELECT id FROM bookings WHERE booking_number = '$1' UNION ALL SELECT x.moved_to_id FROM c JOIN bookings x ON x.id = c.id WHERE x.moved_to_id IS NOT NULL) SELECT id FROM bookings WHERE id IN (SELECT id FROM c) AND status IN ('Pending','Confirmed') LIMIT 1"; }
# a STAFF reschedule as the manager: <booking id> <day> <time> -> the answer, or ERROR:<what>
staff() {
  psql $PGURL -At -q -c "select set_config('request.jwt.claims', '{\"sub\":\"$MGR\",\"role\":\"authenticated\"}', false); set role authenticated;
     select public.reschedule_booking('$1', '$2', '$3', NULL, NULL, 'ZZ801 staff move', NULL)" 2>&1 | tr '\n' ' ' \
    | sed -E 's/.*(deadlock detected).*/ERROR:deadlock/; s/.*(could not serialize).*/ERROR:serialize/; s/.*ERROR: +([A-Za-z_ ]{3,40}).*/ERROR:\1/' || true; }
# the customer's move: <number> <email> <key> <day> <time> -> the jsonb answer, or ERROR:<what>
mv() {
  psql $PGURL -At -q -c "set role service_role; select public.marketplace_reschedule_booking('zz801', '$1', '$2', '$3', '$4', '$5', NULL, 2000, NULL, NULL)" 2>&1 | tr '\n' ' ' \
    | sed -E 's/.*(deadlock detected).*/ERROR:deadlock/; s/.*(could not serialize).*/ERROR:serialize/' || true; }
K() { uuidgen | tr 'A-Z' 'a-z'; }
fail() { echo "FAIL: $*"; exit 1; }
# the class of one answer: OK | DEADLOCK | RETRY (the customer's 40001 / 23505, the edge answers 503) | TIME_GONE | another refusal text
cls() { local a="$1"
  case "$a" in
    *deadlock*) echo DEADLOCK;;
    *ERROR:serialize*|*"duplicate key"*|*"could not serialize"*) echo RETRY;;
    *TIME_GONE*) echo TIME_GONE;;
    *'"success": true'*|*'"success":true'*) echo OK;;
    ERROR:*) echo "$a" | tr ' ' '_' | cut -c1-60;;
    *'"success"'*) echo "REFUSED_$(printf '%s' "$a" | jq -r '.error_code // "?"' 2>/dev/null)";;
    *-*-*-*-*) echo OK;;    # the staff answer is {"id": ..., "booking_number": ...}
    *) echo "OTHER_$a" | tr ' ' '_' | cut -c1-60;;
  esac; }
overlaps() { $P -c "select count(*) from booking_combo_items a join booking_combo_items b on a.therapist_id = b.therapist_id and a.id < b.id and a.date = b.date and a.booking_active and b.booking_active and a.start_time < b.end_time and b.start_time < a.end_time where a.booking_id in (select id from bookings where branch_id = '$BR')"; }
halfmoved() { $P -c "select count(*) from bookings b where b.branch_id = '$BR' and b.service_id = '$CB' and b.status in ('Pending','Confirmed') and (select count(*) from booking_combo_items ci where ci.booking_id = b.id) <> 2"; }
openrows() { $P -c "select count(*) from bookings b where b.branch_id = '$BR' and b.status in ('Pending','Confirmed') and b.customer_email = '$1'"; }
# the open row's people and offsets: "1@13:00 2@13:30" (step 1 Asha, step 2 Bina, in the room), '' if none
steps() { $P -c "select string_agg(right(ci.therapist_id::text,1) || '@' || to_char(ci.start_time,'HH24:MI'), ' ' order by ci.display_order) from booking_combo_items ci join bookings b on b.id = ci.booking_id where b.id = '$1' and ci.room_id = '$RM'"; }
plus30() { $P -c "select to_char('$1'::time + interval '30 minutes', 'HH24:MI')"; }

# one pair. spec = <kind S|C>:<A|B>:<day D1|D2>:<time>; A starts on D1, B on D2. $1 label, $2 spec X, $3 spec Y, $4 start order (XY or YX). Counts into $TMP/tally.<label>
run_pair() {
  local label="$1" X="$2" Y="$3" order="$4" i NA NB BA BB spec target res_dir
  : > "$TMP/tally"
  for i in $(seq 1 "$ROUNDS"); do
    SEQ=$((SEQ + 1)); NA=$(mkc $SEQ "$D1" "a$i@zz801.test"); SEQ=$((SEQ + 1)); NB=$(mkc $SEQ "$D2" "b$i@zz801.test"); BA=$(cur "$NA"); BB=$(cur "$NB")
    act() { # <spec> <outfile>
      local kind=${1%%:*} rest=${1#*:}; local who=${rest%%:*}; rest=${rest#*:}; local day=${rest%%:*}; local tm=${rest#*:}
      local num mail id; if [ "$who" = A ]; then num=$NA; mail="a$i@zz801.test"; id=$BA; else num=$NB; mail="b$i@zz801.test"; id=$BB; fi
      local dd; if [ "$day" = D1 ]; then dd=$D1; else dd=$D2; fi
      if [ "$kind" = S ]; then staff "$id" "$dd" "$tm" > "$2"; else mv "$num" "$mail" "$(K)" "$dd" "$tm" > "$2"; fi; }
    if [ "$order" = XY ]; then ( act "$X" "$TMP/x" ) & ( act "$Y" "$TMP/y" ) & wait; else ( act "$Y" "$TMP/y" ) & ( act "$X" "$TMP/x" ) & wait; fi
    local cx cy; cx=$(cls "$(cat "$TMP/x")"); cy=$(cls "$(cat "$TMP/y")")
    printf '%s\n%s\n' "$cx" "$cy" >> "$TMP/tally"
    # invariants after ANY outcome
    [ "$(overlaps)" = 0 ] || fail "$label/$order round $i: overlapping steps"
    [ "$(halfmoved)" = 0 ] || fail "$label/$order round $i: a half-moved combo"
    local n; for n in "a$i@zz801.test" "b$i@zz801.test"; do [ "$(openrows "$n")" = 1 ] || fail "$label/$order round $i: $n has $(openrows "$n") open rows (x: $(cat "$TMP/x") / y: $(cat "$TMP/y"))"; done
    # a moved booking keeps its people and offsets, at the time it was moved to; a refused one is where it was
    local one; for one in X Y; do
      if [ $one = X ]; then spec=$X; res=$cx; else spec=$Y; res=$cy; fi
      local who=${spec#*:}; who=${who%%:*}; local tm=${spec#*:*:*:}
      if [ "$who" = A ]; then target=$NA; else target=$NB; fi
      local want; if [ "$res" = OK ]; then want="1@$tm 2@$(plus30 "$tm")"; else want="1@10:00 2@10:30"; fi
      [ "$(steps "$(cur "$target")")" = "$want" ] || fail "$label/$order round $i: $who steps are '$(steps "$(cur "$target")")', want '$want' (result $res)"
    done
    $P -c "SET zenly.change_reason='ZZ801'; UPDATE bookings SET status = 'Cancelled' WHERE branch_id = '$BR' AND status IN ('Pending','Confirmed')" >/dev/null
  done
  local dead; dead=$(grep -c DEADLOCK "$TMP/tally" || true)
  local sum; sum=$(sort "$TMP/tally" | uniq -c | awk '{printf "%s=%s ", $2, $1}')
  printf '%-34s %s: %s rounds, deadlocks %s   [%s]\n' "$label" "$order" "$ROUNDS" "$dead" "$sum"
  TOTAL_DEAD=$((TOTAL_DEAD + dead))
  # a designed outcome only: OK, RETRY (customer), TIME_GONE
  if grep -vE '^(OK|RETRY|TIME_GONE|DEADLOCK)$' "$TMP/tally" | grep -q .; then fail "$label/$order: an outcome that is not designed: $(grep -vE '^(OK|RETRY|TIME_GONE|DEADLOCK)$' "$TMP/tally" | sort | uniq -c | tr '\n' ' ')"; fi
}
TOTAL_DEAD=0; SEQ=0
echo "migration 528 here: $HAS528"
for order in XY YX; do
  # staff move to an EARLIER day (B: D2 -> D1) against the customer's move of A (D1 -> D2): the case found in ZNLY-797
  run_pair "staff EARLIER vs customer" "S:B:D1:13:00" "C:A:D2:13:00" $order
  # staff move to a LATER day (A: D1 -> D2) against the customer's move of B (D2 -> D1)
  run_pair "staff LATER vs customer" "S:A:D2:15:00" "C:B:D1:15:00" $order
  # staff move INSIDE one day (B stays on D2) against the customer's move of A across D1 -> D2, and the mirror (A inside D1 against B: D2 -> D1)
  run_pair "staff SAME-DAY(D2) vs customer" "S:B:D2:16:00" "C:A:D2:13:00" $order
  run_pair "staff SAME-DAY(D1) vs customer" "S:A:D1:17:00" "C:B:D1:15:00" $order
  # staff vs staff, opposite directions: A D1 -> D2 and B D2 -> D1
  run_pair "staff vs staff OPPOSITE" "S:A:D2:13:00" "S:B:D1:13:00" $order
done
echo "I1: $TOTAL_DEAD deadlocks in $((10 * ROUNDS)) pairs"
if [ "$TOTAL_DEAD" != 0 ] && [ "${ALLOW_DEADLOCKS:-0}" != 1 ]; then fail "I1: $TOTAL_DEAD deadlocks"; fi

# the same booking moved by staff and by the customer at once: one open row, never two
SAMEOK=0
for i in $(seq 1 "$ROUNDS"); do
  SEQ=$((SEQ + 1)); N=$(mkc $SEQ "$D1" "s$i@zz801.test"); B=$(cur "$N")
  if [ $((i % 2)) = 0 ]; then ( mv "$N" "s$i@zz801.test" "$(K)" "$D2" 13:00 > "$TMP/s.1" ) & ( staff "$B" "$D2" 15:00 > "$TMP/s.2" ) & wait
  else ( staff "$B" "$D2" 15:00 > "$TMP/s.2" ) & ( mv "$N" "s$i@zz801.test" "$(K)" "$D2" 13:00 > "$TMP/s.1" ) & wait; fi
  grep -qi deadlock "$TMP/s.1" "$TMP/s.2" && { [ "${ALLOW_DEADLOCKS:-0}" = 1 ] || fail "same booking round $i: deadlock"; }
  [ "$(openrows "s$i@zz801.test")" -le 1 ] || fail "same booking round $i: two open rows"
  [ "$(halfmoved)" = 0 ] && [ "$(overlaps)" = 0 ] || fail "same booking round $i: half-moved or overlapping"
  $P -c "SET zenly.change_reason='ZZ801'; UPDATE bookings SET status = 'Cancelled' WHERE branch_id = '$BR' AND status IN ('Pending','Confirmed')" >/dev/null
done
echo "same booking, staff + customer at once: $ROUNDS rounds, never two open rows, no half-moved combo"

# I3: no lock before a refusal. The day lock of D2 is held for 5 s by another session; a staff move of a PAID booking must be refused AT ONCE (the helper comes after the cheap refusals).
SEQ=$((SEQ + 1)); NP=$(mkc $SEQ "$D1" "p@zz801.test"); BP=$(cur "$NP")
$P -c "SET zenly.change_reason='ZZ801'; UPDATE bookings SET payment_status = 'paid' WHERE id = '$BP'" >/dev/null
( $P -c "BEGIN; SELECT pg_advisory_xact_lock(hashtext('online:$BR:$D2')); SELECT pg_sleep(5); COMMIT" >/dev/null ) & sleep 0.6
T0=$(perl -MTime::HiRes=time -e 'printf "%.3f", time'); R=$(staff "$BP" "$D2" 13:00); T1_=$(perl -MTime::HiRes=time -e 'printf "%.3f", time')
wait
EL=$(awk -v a="$T0" -v b="$T1_" 'BEGIN { printf "%.1f", b - a }')
case "$R" in *BOOKING_PAID*) ;; *) fail "I3: the paid booking was not refused with BOOKING_PAID: $R";; esac
awk -v e="$EL" 'BEGIN { exit !(e < 2.0) }' || fail "I3: the refusal of a paid booking waited ${EL}s for a day lock it should not have taken"
[ "$($P -c "select date::text || ' ' || status from bookings where id = '$BP'")" = "$D1 Confirmed" ] || fail "I3: the refused booking changed"
echo "I3: a staff move of a PAID booking while the day lock is held elsewhere: refused with BOOKING_PAID in ${EL}s (no day lock taken before the refusal), the row is unchanged"

# lock_timeout: a staff move that must WAIT for a day lock waits as long as the holder holds it (7 s), well past 527/528's migration-scope '5s', then moves
SEQ=$((SEQ + 1)); NW=$(mkc $SEQ "$D3" "w@zz801.test"); BW=$(cur "$NW")
LT=$(psql $PGURL -At -q -c "set role authenticated; show lock_timeout" | tail -1)
( $P -c "BEGIN; SELECT pg_advisory_xact_lock(hashtext('online:$BR:$D2')); SELECT pg_sleep(7); COMMIT" >/dev/null ) & sleep 0.6
T0=$(perl -MTime::HiRes=time -e 'printf "%.3f", time'); R=$(staff "$BW" "$D2" 13:00); T1_=$(perl -MTime::HiRes=time -e 'printf "%.3f", time')
wait
EL=$(awk -v a="$T0" -v b="$T1_" 'BEGIN { printf "%.1f", b - a }')
[ "$(cls "$R")" = OK ] || fail "lock_timeout: the waiting staff move did not succeed: $R"
awk -v e="$EL" 'BEGIN { exit !(e >= 5.5) }' || fail "lock_timeout: the staff move waited only ${EL}s (the holder held 7 s): something cut the wait"
echo "lock_timeout (the function session's setting: $LT): a staff move waited ${EL}s for a day lock held 7 s and then moved: migration 527/528's SET LOCAL lock_timeout does not reach the function calls"
echo "801 concurrent PASSED"
