#!/usr/bin/env bash
# ZNLY-778 AC13 + AC9: the customer's cancel against a staff payment and a staff check-in, in two real sessions, both orders; and one key used twice at once.
# Needs COMMITTED rows, payments among them (immutable), so it wants a THROWAWAY local database with prod's structure and the migrations up to 519
# (scripts/ci/db-up.sh builds one). It leaves its ZZ778C rows behind: drop the database afterwards. Never point it at the shared 56422.
# Usage: PGURL=postgresql://postgres:postgres@127.0.0.1:<port>/postgres bash supabase/tests/znly-778-concurrent.sh   -> prints "778 concurrent PASSED"
set -euo pipefail
: "${PGURL:?set PGURL to a THROWAWAY local database url}"
P="psql $PGURL -v ON_ERROR_STOP=1 -At -q"
CONN=$($P -c '\conninfo') || { echo "refusing: cannot connect"; exit 2; }
SERVER=$(printf '%s\n' "$CONN" | awk -F'|' '$1 == "Host Address" { a = $2 } $1 == "Host" { h = $2 } END { print (a != "" ? a : h) }')
case "$SERVER" in 127.0.0.1|::1) ;; *) echo "refusing: psql connected to '$SERVER', not a loopback address"; exit 2;; esac
[ "$($P -c "select count(*) from users where email = 'admin@smoke.test'")" = 0 ] || { echo "refusing: this is the shared smoke database; use a throwaway one"; exit 2; }
TMP=$(mktemp -d); trap 'rm -rf "$TMP"; kill $(jobs -p) 2>/dev/null || true' EXIT
uuid() { uuidgen | tr 'A-Z' 'a-z'; }
fail() { echo "FAIL: $*"; exit 1; }
ORG=$(uuid); BR=$(uuid); SVC=$(uuid); MGR=$(uuid); THER=$(uuid); SLUG="zz778c-${ORG:0:8}"
$P >/dev/null <<SQL
SELECT set_config('zenly.change_reason', 'ZZ778C fixture', false);
INSERT INTO organizations (id, name, code, slug, settings, marketplace_booking_enabled, require_customer_phone)
  VALUES ('$ORG', 'ZZ778C', 'Z${ORG:0:6}', '$SLUG', '{"customer_cancel_enabled": true}', true, false);
INSERT INTO branches (id, name, org_id, is_active, open_time, close_time) VALUES ('$BR', 'ZZ778C b', '$ORG', true, '06:00', '23:00');
INSERT INTO rooms (branch_id, name, capacity, is_active) VALUES ('$BR', 'ZZ778C room', 20, true);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id) VALUES ('$SVC', 'ZZ778C cut', 60, 1000, '$ORG');
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff) VALUES ('$THER', '$BR', 'ZZ778C Asha', 'Female', '$ORG', true, true);
INSERT INTO auth.users (id, email) VALUES ('$MGR', '$SLUG@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility) VALUES ('$MGR', '$SLUG@example.test', 'ZZ778C mgr', 'manager', '$BR', '$ORG', 'email', 'all');
INSERT INTO user_branches (user_id, branch_id) VALUES ('$MGR', '$BR');
-- a check-in is only allowed on the day itself, a customer cancel only before the start: switch the day rule off here (throwaway database) so one future booking can race both
DO \$\$ DECLARE t text; BEGIN
  FOR t IN SELECT g.tgname FROM pg_trigger g JOIN pg_proc f ON f.oid = g.tgfoid WHERE g.tgrelid = 'public.bookings'::regclass AND f.proname = 'enforce_no_future_status' LOOP
    EXECUTE format('ALTER TABLE public.bookings DISABLE TRIGGER %I', t);
  END LOOP;
END \$\$;
SQL
N=0
visit() {  # a fresh Confirmed two-service marketplace visit on its own day; sets VIS, B1, B2, NUM, DAY
  N=$((N + 1)); VIS=$(uuid); B1=$(uuid); B2=$(uuid)
  DAY=$($P -c "select (now() AT TIME ZONE 'Asia/Kathmandu')::date + 2 + $N")
  $P >/dev/null <<SQL
INSERT INTO bookings (id, branch_id, room_id, service_id, therapist_id, customer_name, customer_email, customer_phone, date, start_time, base_amount, discount_amount, created_by, booking_source, visit_id)
SELECT x.id, '$BR', (select id from rooms where branch_id = '$BR'), '$SVC', '$THER', 'ZZ778C guest', 'guest@zz778c.test', '9800077800', '$DAY', x.t, 1000, 0, '$MGR', 'marketplace', '$VIS'
FROM (VALUES ('$B1'::uuid, time '10:00'), ('$B2'::uuid, time '11:00')) x(id, t);
UPDATE bookings SET status = 'Confirmed' WHERE visit_id = '$VIS';
SQL
  NUM=$($P -c "select booking_number from bookings where id = '$B1'")
}
as_staff() { echo "select set_config('request.jwt.claims', '{\"sub\":\"$MGR\",\"role\":\"authenticated\"}', true); set local role authenticated;"; }
cancel_sql() { echo "set local role service_role; select public.marketplace_cancel_booking('$SLUG', '$NUM', 'guest@zz778c.test', '$1');"; }
pay_sql() { echo "$(as_staff) select public.record_booking_payment('$B2', '[{\"payment_mode\":\"Cash\",\"amount\":1000}]', '$(uuid)');"; }
checkin_sql() { echo "$(as_staff) update bookings set status = 'In-Progress' where id = '$B2';"; }
state() { $P -c "select string_agg(status::text || '/' || payment_status::text, ' ' order by start_time) || ' payments=' || (select count(*) from payments p join bookings pb on pb.id = p.booking_id where pb.visit_id = '$VIS') from bookings where visit_id = '$VIS'"; }
run() { $P -c "BEGIN; $1 COMMIT;" 2>&1 || true; }                                   # one session, output and errors
# $1 runs first and holds its transaction open for 3s; $2 starts 1.2s later and must wait for it. Sets FIRST, SECOND, WAITED.
ordered() {
  $P -c "BEGIN; $1 SELECT pg_sleep(3); COMMIT;" > "$TMP/first" 2>&1 & local pid=$!
  sleep 1.2
  local t0; t0=$(date +%s); SECOND=$(run "$2"); WAITED=$(($(date +%s) - t0))
  wait $pid || fail "the first session failed: $(cat "$TMP/first")"
  FIRST=$(cat "$TMP/first")
  [ "$WAITED" -ge 1 ] || fail "the second session did not wait for the first (answered in ${WAITED}s): $SECOND"
}
has() { case "$1" in *"$2"*) ;; *) fail "$3: expected '$2' in: $1";; esac; }
is() { [ "$1" = "$2" ] || fail "$3: expected '$2', got '$1'"; }

visit; ordered "$(pay_sql)" "$(cancel_sql "$(uuid)")"
has "$SECOND" '"error_code": "PAID"' "payment first"
is "$(state)" "Confirmed/unpaid Confirmed/paid payments=1" "payment first"
echo "PASS payment first, then cancel: cancel waited ${WAITED}s -> PAID; $(state)"

visit; ordered "$(cancel_sql "$(uuid)")" "$(pay_sql)"
has "$FIRST" '"success": true' "cancel first (payment)"
has "$SECOND" 'INVALID_PAYMENT_STATE' "cancel first (payment)"
is "$(state)" "Cancelled/unpaid Cancelled/unpaid payments=0" "cancel first (payment)"
echo "PASS cancel first, then payment: payment waited ${WAITED}s -> INVALID_PAYMENT_STATE; $(state)"

visit; ordered "$(checkin_sql)" "$(cancel_sql "$(uuid)")"
has "$SECOND" '"error_code": "STARTED"' "check-in first"
is "$(state)" "Confirmed/unpaid In-Progress/unpaid payments=0" "check-in first"
echo "PASS check-in first, then cancel: cancel waited ${WAITED}s -> STARTED; $(state)"

visit; ordered "$(cancel_sql "$(uuid)")" "$(checkin_sql)"
has "$FIRST" '"success": true' "cancel first (check-in)"
has "$SECOND" 'INVALID_STATUS_TRANSITION' "cancel first (check-in)"
is "$(state)" "Cancelled/unpaid Cancelled/unpaid payments=0" "cancel first (check-in)"
echo "PASS cancel first, then check-in: check-in waited ${WAITED}s -> INVALID_STATUS_TRANSITION; $(state)"

# the online day lock (514): held by someone else, the cancel waits for it at its status UPDATE, then goes through
visit; ordered "select pg_advisory_xact_lock(hashtext('online:$BR:$DAY'));" "$(cancel_sql "$(uuid)")"
has "$SECOND" '"success": true' "day lock"
echo "PASS online day lock held by another session: cancel waited ${WAITED}s, then cancelled"

# AC9: the same key twice at once on one visit: the second waits on the row locks and replays
visit; KEY=$(uuid); ordered "$(cancel_sql "$KEY")" "$(cancel_sql "$KEY")"
A=$(printf '%s\n' "$FIRST" | grep '"success"'); B=$(printf '%s\n' "$SECOND" | grep '"success"')
has "$A" '"already_cancelled": false' "same key"
is "$B" "$A" "same key: the replay is the first answer verbatim"
echo "PASS same key, same visit, at once: second waited ${WAITED}s -> the first answer verbatim"

# the same key twice at once on two visits: no shared row, so the key's primary key decides; the loser rolls back (the edge function answers 503 RETRY)
visit; KEY=$(uuid); ONE=$(cancel_sql "$KEY"); visit; TWO=$(cancel_sql "$KEY")
ordered "$ONE" "$TWO"
has "$SECOND" 'duplicate key value violates unique constraint "marketplace_cancel_requests_pkey"' "same key, two visits"
is "$(state)" "Confirmed/unpaid Confirmed/unpaid payments=0" "same key, two visits"
has "$(run "$TWO")" 'IDEMPOTENCY_KEY_CONFLICT' "same key, two visits, the retry"
echo "PASS same key, two visits, at once: 23505 (-> 503 RETRY), nothing cancelled; the retry -> IDEMPOTENCY_KEY_CONFLICT"

# R5: a staff reschedule against a cancel on the old number. Never `success` while a Pending/Confirmed copy of the booking is left.
move_sql() { echo "$(as_staff) select public.reschedule_booking('$1', '$DAY', '16:00', '$THER', NULL, 'zz778c move');"; }
left() { $P -c "select count(*) from bookings where visit_id $1 and status in ('Pending','Confirmed')"; }
single() {  # a fresh Confirmed single-service marketplace booking, no visit; sets B2, NUM, DAY
  visit
  $P -c "delete from bookings where id = '$B1'; update bookings set visit_id = null where id = '$B2';" >/dev/null
  NUM=$($P -c "select booking_number from bookings where id = '$B2'")
}
copies() { $P -c "with recursive c(id) as (select '$B2'::uuid union all select b.moved_to_id from c join bookings b on b.id = c.id where b.moved_to_id is not null)
                  select count(*) from c join bookings b on b.id = c.id where b.status in ('Pending','Confirmed')"; }

single; C=$(cancel_sql "$(uuid)"); ordered "$(move_sql "$B2")" "$C"
has "$SECOND" 'a booking was moved while waiting' "move first, single"
is "$(copies)" "1" "move first, single: refused, the new row still stands"
has "$(run "$C")" '"success": true' "move first, single, the retry"
is "$(copies)" "0" "move first, single, the retry"
echo "PASS R5 move first, then cancel on the old number (single): cancel waited ${WAITED}s -> 40001 (-> 503 RETRY); the retry cancelled the new row"

single; ordered "$(cancel_sql "$(uuid)")" "$(move_sql "$B2")"
has "$FIRST" '"success": true' "cancel first, single"
has "$SECOND" 'cannot reschedule a Cancelled booking' "cancel first, single"
is "$(copies)" "0" "cancel first, single"
echo "PASS R5 cancel first, then move (single): move waited ${WAITED}s -> refused; no copy left"

visit; C=$(cancel_sql "$(uuid)"); ordered "$(move_sql "$B2")" "$C"
has "$SECOND" 'a booking was moved while waiting' "move first, sibling"
is "$(left "= '$VIS'")" "2" "move first, sibling: nothing cancelled"
has "$(run "$C")" '"success": true' "move first, sibling, the retry"
is "$(left "= '$VIS'")" "0" "move first, sibling, the retry"
echo "PASS R5 move of the other service first, then cancel (visit): cancel waited ${WAITED}s -> 40001; the retry cancelled both services"

visit; ordered "$(cancel_sql "$(uuid)")" "$(move_sql "$B2")"
has "$FIRST" '"success": true' "cancel first, sibling"
has "$SECOND" 'cannot reschedule a Cancelled booking' "cancel first, sibling"
is "$(left "= '$VIS'")" "0" "cancel first, sibling"
echo "PASS R5 cancel first, then move of the other service (visit): move waited ${WAITED}s -> refused; no copy left"

# unforced: both started together, RUNS times per pair and order. Never a deadlock; never a cancelled visit with a payment or a service under way.
RUNS=${RUNS:-40}
for kind in payment checkin; do
  for first in staff cancel; do
    won=0; lost=0
    for i in $(seq 1 "$RUNS"); do
      visit
      [ $kind = payment ] && s=$(pay_sql) || s=$(checkin_sql)
      c=$(cancel_sql "$(uuid)")
      t1=$s; t2=$c; [ $first = cancel ] && { t1=$c; t2=$s; }
      ( run "$t1" > "$TMP/a" ) & ( sleep "0.0$((RANDOM % 4))"; run "$t2" > "$TMP/b" ) & wait
      if grep -qi 'deadlock' "$TMP/a" "$TMP/b"; then fail "$kind, $first first, run $i: deadlock: $(cat "$TMP/a" "$TMP/b")"; fi
      st=$(state)
      case "$kind:$st" in
        *:"Cancelled/unpaid Cancelled/unpaid payments=0") won=$((won + 1));;
        payment:"Confirmed/unpaid Confirmed/paid payments=1"|checkin:"Confirmed/unpaid In-Progress/unpaid payments=0") lost=$((lost + 1));;
        *) fail "$kind, $first first, run $i: bad end state '$st': $(cat "$TMP/a" "$TMP/b")";;
      esac
    done
    echo "PASS $kind vs cancel, $first started first: $RUNS runs, 0 deadlocks, 0 bad states (cancel won $won, staff won $lost)"
  done
done
echo "778 concurrent PASSED"
