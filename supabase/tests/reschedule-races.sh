#!/usr/bin/env bash
# Customer reschedule (migrations 527/528): race tests with REAL parallel connections, and a measure of whether the two calls truly overlapped.
# Needs COMMITTED rows, so it builds a ZZRACE studio in a LOCAL database and removes it again. Needs bash 4+ (macOS: brew install bash), psql, jq.
# Usage: PGURL=postgresql://postgres:postgres@127.0.0.1:58322/postgres bash supabase/tests/reschedule-races.sh   -> prints the result table and "reschedule races PASSED"
#   ROUNDS=20 (per race and per start order: AB and BA, so a race runs 2 x ROUNDS times)   ONLY="R1 R2" (run some races)   EVIDENCE_DIR=<dir> (default: a temp dir, printed when a round fails)
# How two calls really run together: each call is its own psql process (own connection, own transaction, as the edge function's rpc is). Every worker connects, SETs its role, then sleeps INSIDE the
# database until one shared start time (database clock, 0.6 s ahead), so connection set-up is out of the race. The second caller starts 0 / 1.5 / 4 ms after the first (cycling), and which of the
# two is first alternates (order AB / BA). Each call reports its own start and end (database clock): two calls OVERLAPPED when the later start is before the earlier end.
# Races: R1 two customers, one free slot, one person: one OK, one TIME_GONE.   R2 one booking, two tabs: different keys, different slots.   R2b one booking, one key twice.
#        R3a customer move vs staff move of the SAME booking.   R3b/R3c a staff move and a customer move of two bookings over the same two days, both directions (the 528 deadlock case).
# A failing round is KEPT as evidence (worker output + row dump) and the race goes on, so the table shows how often; the script exits 1 if any round failed.
set -uo pipefail
: "${PGURL:?set PGURL to the LOCAL database url}"
[ "${BASH_VERSINFO[0]}" -ge 4 ] || { echo "needs bash 4+ (macOS: brew install bash)"; exit 2; }
command -v jq >/dev/null || { echo "needs jq"; exit 2; }
ROUNDS="${ROUNDS:-20}"
ONLY="${ONLY:-R1 R2 R2b R3a R3b R3c}"
P="psql $PGURL -X -v ON_ERROR_STOP=1 -At -q"
CONN=$($P -c '\conninfo') || { echo "refusing: cannot connect"; exit 2; }
SERVER=$(printf '%s\n' "$CONN" | awk -F'|' '$1 == "Host Address" { a = $2 } $1 == "Host" { h = $2 } END { print (a != "" ? a : h) }')
case "$SERVER" in 127.0.0.1|::1) ;; *) echo "refusing: psql connected to '$SERVER', not a loopback address"; exit 2;; esac
[ "$($P -c "select to_regprocedure('public.marketplace_reschedule_booking(text,text,text,uuid,date,time without time zone,uuid,numeric,text[],timestamptz)') is not null")" = t ] || { echo "refusing: migration 527 is not applied here"; exit 2; }
[ "$($P -c "select to_regprocedure('public._take_day_locks(uuid,date,date)') is not null")" = t ] || { echo "refusing: migration 528 is not applied here"; exit 2; }
TMP=$(mktemp -d); EVID="${EVIDENCE_DIR:-$TMP/evidence}"; mkdir -p "$EVID"; RES="$TMP/results.tsv"; : > "$RES"; : > "$TMP/msgs"
ORG=52800000-0000-0000-0000-00000000000a; BR=52800000-0000-0000-0000-0000000000a1; RM=52800000-0000-0000-0000-0000000e00a1; SV=52800000-0000-0000-0000-0000000f00a1
T1=52800000-0000-0000-0000-000000000001; T2=52800000-0000-0000-0000-000000000002; T3=52800000-0000-0000-0000-000000000003; MGR=52800000-0000-0000-0000-000000000102
cleanup() {
  $P -c "SET zenly.change_reason='ZZRACE cleanup';
         DELETE FROM marketplace_reschedule_requests WHERE visit_key IN (SELECT COALESCE(visit_id, id) FROM bookings WHERE branch_id = '$BR') OR old_booking_ids && ARRAY(SELECT id FROM bookings WHERE branch_id = '$BR');
         DELETE FROM notifications WHERE user_id = '$MGR';
         DELETE FROM bookings WHERE branch_id = '$BR';
         DELETE FROM customers WHERE org_id = '$ORG';
         DELETE FROM audit_logs WHERE branch_id = '$BR' OR changed_by = '$MGR';
         DELETE FROM user_branches WHERE user_id = '$MGR'; DELETE FROM users WHERE id = '$MGR'; DELETE FROM auth.users WHERE id = '$MGR';
         DELETE FROM rooms WHERE branch_id = '$BR'; DELETE FROM therapists WHERE branch_id = '$BR'; DELETE FROM services WHERE org_id = '$ORG';
         DELETE FROM audit_logs WHERE branch_id = '$BR';
         DELETE FROM branches WHERE id = '$BR'; DELETE FROM organizations WHERE id = '$ORG';" >/dev/null \
    || { echo "CLEANUP FAILED: remove the ZZRACE org $ORG and its rows by hand"; return 1; }
}
trap 'rc=$?; cleanup || rc=1; [ -s "$TMP/failed" ] || rm -rf "$TMP"; exit $rc' EXIT
cleanup >/dev/null 2>&1 || true
$P <<SQL
SET zenly.change_reason='ZZRACE setup';
INSERT INTO organizations (id, name, code, slug, settings, marketplace_booking_enabled, require_customer_phone) VALUES ('$ORG', 'ZZRACE', 'ZZRACE', 'zzrace', '{"customer_reschedule_enabled": true, "customer_reschedule_cutoff_hours": 0}', true, false);
INSERT INTO branches (id, name, org_id, is_active, open_time, close_time, advance_booking_days) VALUES ('$BR', 'ZZRACE b', '$ORG', true, '06:00', '23:00', 365);
INSERT INTO rooms (id, branch_id, name, capacity, is_active) VALUES ('$RM', '$BR', 'ZZRACE room', 50, true);
INSERT INTO services (id, name, duration_minutes, price_npr, org_id, price_type) VALUES ('$SV', 'ZZRACE Cut', 60, 1000, '$ORG', 'fixed');
INSERT INTO therapists (id, branch_id, name, gender, org_id, is_active, is_service_staff, show_online) VALUES
  ('$T1', '$BR', 'ZZRACE Asha', 'Female', '$ORG', true, true, true), ('$T2', '$BR', 'ZZRACE Bina', 'Female', '$ORG', true, true, true), ('$T3', '$BR', 'ZZRACE Chitra', 'Female', '$ORG', true, true, true);
INSERT INTO auth.users (id, email) VALUES ('$MGR', 'zzrace-mgr@example.test');
INSERT INTO users (id, email, full_name, role, branch_id, org_id, login_access, calendar_visibility, is_active) VALUES ('$MGR', 'zzrace-mgr@example.test', 'ZZ Manager', 'manager', '$BR', '$ORG', 'email', 'all', true);
INSERT INTO user_branches (user_id, branch_id) VALUES ('$MGR', '$BR');
SQL

DAY() { echo "((now() at time zone 'Asia/Kathmandu')::date + $1)"; }   # SQL text for "today (Nepal) + n days"
PH=0
# mk <email> <day offset> <time> <therapist> <staff: 0 = a customer's own online booking | 1 = made at the desk by the manager> -> "<id>|<booking number>"
mk() {
  PH=$((PH + 1)); local cb="NULL" src="'marketplace'"; [ "$5" = 1 ] && { cb="'$MGR'"; src="NULL"; }
  $P -c "SET zenly.change_reason='ZZRACE';
    INSERT INTO bookings (branch_id, room_id, service_id, therapist_id, customer_name, customer_email, customer_phone, date, start_time, status, base_amount, discount_amount, created_by, booking_source)
    VALUES ('$BR', '$RM', '$SV', '$4', 'ZZRACE guest', '$1', '9800$(printf %06d "$PH")', $(DAY "$2"), '$3', 'Confirmed', 1000, 0, $cb, $src) RETURNING id || '|' || booking_number" | head -1
}
# worker <out file> <target epoch> <mkt|staff> <sql expression>: one psql process = one connection. Prints RES|start|end|sqlstate|message|answer
worker() {
  local out="$1" target="$2" kind="$3" sql="$4" f; f=$(mktemp "$TMP/w.XXXXXX")
  {
    echo '\set ON_ERROR_STOP off'; echo '\set VERBOSITY terse'
    if [ "$kind" = staff ]; then echo "set role authenticated;"; echo "select set_config('request.jwt.claims', '{\"sub\":\"$MGR\",\"role\":\"authenticated\"}', false);"; else echo "set role service_role;"; fi
    echo "set statement_timeout = '25s';"
    echo "select pg_sleep(greatest(0, $target - extract(epoch from clock_timestamp())));"
    echo '\set r ""'
    echo 'select extract(epoch from clock_timestamp()) as t0 \gset'
    echo "select ($sql)::text as r \\gset"
    echo 'select extract(epoch from clock_timestamp()) as t1 \gset'
    echo "select 'RES|' || :'t0' || '|' || :'t1' || '|' || :'LAST_ERROR_SQLSTATE' || '|' || replace(:'LAST_ERROR_MESSAGE', '|', '/') || '|' || :'r';"
  } > "$f"
  psql "$PGURL" -X -At -q -f "$f" > "$out" 2>&1
}
mkt() { echo "public.marketplace_reschedule_booking('zzrace', '$1', '$2', '$3'::uuid, $(DAY "$4"), '$5'::time, '$6'::uuid, 1000, NULL, NULL)"; }   # number email key day time therapist
staff() { echo "public.reschedule_booking('$1'::uuid, $(DAY "$2"), '$3'::time, '$4'::uuid, NULL, 'ZZRACE staff move')"; }                               # booking id day time therapist
K() { uuidgen | tr 'A-Z' 'a-z'; }
fld() { grep -m1 '^RES|' "$1" | cut -d'|' -f"$2"; }                          # 2 start, 3 end, 4 sqlstate, 5 message, 6+ answer
ans() { grep -m1 '^RES|' "$1" | cut -d'|' -f6-; }
cls() {   # outcome of one call: OK | OK+replayed | <error_code> | E<sqlstate> | NORESULT
  [ -n "$(fld "$1" 2)" ] || { echo NORESULT; return; }
  local ec; ec=$(fld "$1" 4); [ "$ec" = 00000 ] || { echo "E$ec"; return; }
  jq -r 'if .success == true or (has("id") and has("booking_number")) then (if .replayed == true then "OK+replayed" else "OK" end) else (.error_code // "REFUSED?") end' <<<"$(ans "$1")" 2>/dev/null || echo "ANSWER?"
}
# race <out a> <out b> <order AB|BA> <round> <kind a> <sql a> <kind b> <sql b>   -> sets OVL (1 = the two calls overlapped) and OVLMS
race() {
  local oa="$1" ob="$2" ord="$3" i="$4" now base d1 d2 ta tb
  now=$($P -c "select extract(epoch from clock_timestamp())"); base=$(awk -v t="$now" 'BEGIN{printf "%.6f", t + 0.6}')
  case $((i % 3)) in 0) d1=0;; 1) d1=0.0015;; 2) d1=0.004;; esac
  if [ "$ord" = AB ]; then ta=$base; tb=$(awk -v t="$base" -v d="$d1" 'BEGIN{printf "%.6f", t + d}'); else tb=$base; ta=$(awk -v t="$base" -v d="$d1" 'BEGIN{printf "%.6f", t + d}'); fi
  if [ "$ord" = AB ]; then worker "$oa" "$ta" "$5" "$6" & worker "$ob" "$tb" "$7" "$8" & else worker "$ob" "$tb" "$7" "$8" & worker "$oa" "$ta" "$5" "$6" & fi
  wait
  local f; for f in "$oa" "$ob"; do [ "$(fld "$f" 4)" = 00000 ] || printf '%s\t%s\t%s\n' "$RACE" "$(fld "$f" 4)" "$(fld "$f" 5)" >> "$TMP/msgs"; done   # every RAISED error, with its text
  OVL=0; OVLMS=NA
  local a0 a1 b0 b1; a0=$(fld "$oa" 2); a1=$(fld "$oa" 3); b0=$(fld "$ob" 2); b1=$(fld "$ob" 3)
  if [ -n "$a0$b0" ] && [ -n "$a1" ] && [ -n "$b1" ]; then
    OVLMS=$(awk -v a0="$a0" -v a1="$a1" -v b0="$b0" -v b1="$b1" 'BEGIN{s=(a0>b0?a0:b0); e=(a1<b1?a1:b1); printf "%.1f", (e-s)*1000}')
    awk -v m="$OVLMS" 'BEGIN{exit !(m > 0)}' && OVL=1
  fi
}
# record <race> <round> <order> <class a> <class b> <extra> <PASS|FAIL> <note>; a FAIL keeps the evidence
record() {
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$1" "$2" "$3" "$4" "$5" "$OVL" "$OVLMS" "$7" "$6${8:+ | $8}" >> "$RES"
  if [ "$7" = FAIL ]; then
    local d="$EVID/$1-r$2-$3"; mkdir -p "$d"; cp "$TMP"/o.* "$d"/ 2>/dev/null
    $P -c "select booking_number, status, date, start_time, therapist_id, id, moved_to_id, visit_id, customer_email from bookings where branch_id = '$BR' and customer_email like '$9%' order by created_at" > "$d/rows.txt" 2>&1
    echo "$1 round $2 ($3) FAIL: $4 / $5: $8" >> "$TMP/failed"; echo "  FAIL $1 round $2 $3: $4 / $5: $8"
  fi
}
# tidy <email prefix>: cancel every row of this round so the days and slots are free for the next one
tidy() { $P -c "SET zenly.change_reason='ZZRACE'; UPDATE bookings SET status = 'Cancelled' WHERE branch_id = '$BR' AND customer_email LIKE '$1%' AND status IN ('Pending','Confirmed')" >/dev/null; rm -f "$TMP"/o.*; }
openrows() { $P -c "select count(*) from bookings where branch_id = '$BR' and customer_email like '$1%' and status in ('Pending','Confirmed')"; }
allrows()  { $P -c "select count(*) from bookings where branch_id = '$BR' and customer_email like '$1%'"; }
reqs()     { $P -c "select count(*) from marketplace_reschedule_requests where old_booking_ids && ARRAY[$1]::uuid[]"; }
want() { [ "$2" = "$3" ] || NOTE="$NOTE; $1: want $2, got $3"; }

# ── R1: two different customers, two bookings, one free slot, one person: exactly one OK, the other TIME_GONE; no half-written row ─────────────────────────────
r1() { local i=$1 ord=$2 p="r1-$i-$ord-" NOTE="" A B ia na ib nb K1 K2
  A=$(mk "${p}a@zzrace.test" 40 10:00 $T2 0); B=$(mk "${p}b@zzrace.test" 40 12:00 $T2 0); ia=${A%%|*}; na=${A##*|}; ib=${B%%|*}; nb=${B##*|}; K1=$(K); K2=$(K)
  race "$TMP/o.a" "$TMP/o.b" "$ord" "$i" mkt "$(mkt "$na" "${p}a@zzrace.test" "$K1" 41 15:00 $T2)" mkt "$(mkt "$nb" "${p}b@zzrace.test" "$K2" 41 15:00 $T2)"
  local ca cb; ca=$(cls "$TMP/o.a"); cb=$(cls "$TMP/o.b")
  { [ "$ca" = OK ] && [ "$cb" = TIME_GONE ]; } || { [ "$ca" = TIME_GONE ] && [ "$cb" = OK ]; } || NOTE="$NOTE; want one OK and one TIME_GONE"
  want "open rows in the contested slot" 1 "$($P -c "select count(*) from bookings where branch_id='$BR' and therapist_id='$T2' and date=$(DAY 41) and start_time='15:00' and status in ('Pending','Confirmed')")"
  want "open rows of the two customers" 2 "$(openrows "$p")"; want "all rows of the two customers (2 old + 1 new)" 3 "$(allrows "$p")"
  want "move requests counted for the two bookings" 1 "$(reqs "'$ia','$ib'")"
  want "loser's old row still open and unmoved" 1 "$($P -c "select count(*) from bookings where id in ('$ia','$ib') and status in ('Pending','Confirmed') and moved_to_id is null")"
  record R1 "$i" "$ord" "$ca" "$cb" "" "$([ -z "$NOTE" ] && echo PASS || echo FAIL)" "${NOTE#; }" "$p"; tidy "$p"
}
# ── R2: ONE booking, the same customer, two tabs: different keys, different target days ────────────────────────────────────────────────────────────────────
r2() { local i=$1 ord=$2 p="r2-$i-$ord-" NOTE="" A io no K1 K2 ca cb win lose lc retry=""
  A=$(mk "${p}a@zzrace.test" 60 10:00 $T1 0); io=${A%%|*}; no=${A##*|}; K1=$(K); K2=$(K)
  race "$TMP/o.a" "$TMP/o.b" "$ord" "$i" mkt "$(mkt "$no" "${p}a@zzrace.test" "$K1" 61 13:00 $T1)" mkt "$(mkt "$no" "${p}a@zzrace.test" "$K2" 62 13:00 $T1)"
  ca=$(cls "$TMP/o.a"); cb=$(cls "$TMP/o.b")
  if [ "$ca" = OK ] && [ "$cb" != OK ]; then win=61 lose=62 lc=$cb; elif [ "$cb" = OK ] && [ "$ca" != OK ]; then win=62 lose=61 lc=$ca; else NOTE="$NOTE; want exactly one OK"; win=0 lose=0 lc=; fi
  want "open rows of the visit" 1 "$(openrows "$p")"; want "all rows (old + one new)" 2 "$(allrows "$p")"; want "move requests counted" 1 "$(reqs "'$io'")"
  [ "$win" != 0 ] && { want "the open row is on the winner's day" 1 "$($P -c "select count(*) from bookings where branch_id='$BR' and customer_email like '$p%' and status in ('Pending','Confirmed') and date=$(DAY $win)")"
                       want "nothing on the loser's day" 0 "$($P -c "select count(*) from bookings where branch_id='$BR' and customer_email like '$p%' and date=$(DAY $lose)")"; }
  # the loser's tap again (what the page does after a 503 RETRY): its own key, its own target
  if [ -n "$lc" ] && [ "${lc:0:1}" = E ]; then
    local rk; rk=$(K); worker "$TMP/o.retry" "$($P -c "select extract(epoch from clock_timestamp())")" mkt "$(mkt "$no" "${p}a@zzrace.test" "$rk" "$lose" 13:00 $T1)"; retry="loser retry: $(cls "$TMP/o.retry")"
  fi
  record R2 "$i" "$ord" "$ca" "$cb" "$retry" "$([ -z "$NOTE" ] && echo PASS || echo FAIL)" "${NOTE#; }" "$p"; tidy "$p"
}
# ── R2b: ONE booking, ONE key, two calls at once: one move; both callers get the same answer ─────────────────────────────────────────────────────────────────
r2b() { local i=$1 ord=$2 p="r2b-$i-$ord-" NOTE="" A io no KEY ca cb na nb retry="" verdict=PASS
  A=$(mk "${p}a@zzrace.test" 70 10:00 $T1 0); io=${A%%|*}; no=${A##*|}; KEY=$(K)
  race "$TMP/o.a" "$TMP/o.b" "$ord" "$i" mkt "$(mkt "$no" "${p}a@zzrace.test" "$KEY" 71 13:00 $T1)" mkt "$(mkt "$no" "${p}a@zzrace.test" "$KEY" 71 13:00 $T1)"
  ca=$(cls "$TMP/o.a"); cb=$(cls "$TMP/o.b"); na=$(jq -r '.booking_number // empty' <<<"$(ans "$TMP/o.a")" 2>/dev/null); nb=$(jq -r '.booking_number // empty' <<<"$(ans "$TMP/o.b")" 2>/dev/null)
  if [ "${ca:0:2}" = OK ] && [ "${cb:0:2}" = OK ] && [ -n "$na" ] && [ "$na" = "$nb" ]; then retry="identical answers (new number $na)"
  else
    # a caller that got a raised 40001 / 23505 retries with the same key, as the edge function's RETRY does
    local f
    for f in a b; do
      if [ "$(cls "$TMP/o.$f")" != OK ] && [ "$(cls "$TMP/o.$f")" != OK+replayed ]; then worker "$TMP/o.rt$f" "$($P -c "select extract(epoch from clock_timestamp())")" mkt "$(mkt "$no" "${p}a@zzrace.test" "$KEY" 71 13:00 $T1)"; retry="$retry caller $f retried: $(cls "$TMP/o.rt$f");"; fi
    done
    local win; win=$(jq -r '.booking_number // empty' <<<"$(ans "$TMP/o.a")$(ans "$TMP/o.b")" 2>/dev/null | head -1)
    for f in rta rtb; do [ -f "$TMP/o.$f" ] && { [ "$(cls "$TMP/o.$f")" = OK+replayed ] && [ "$(jq -r '.booking_number // empty' <<<"$(ans "$TMP/o.$f")")" = "$win" ] || NOTE="$NOTE; the retry did not replay the winner's answer"; }; done
    verdict=RETRY
  fi
  want "request rows for the key" 1 "$($P -c "select count(*) from marketplace_reschedule_requests where idempotency_key = '$KEY'")"
  want "open rows" 1 "$(openrows "$p")"; want "all rows (old + one new)" 2 "$(allrows "$p")"
  [ -z "$NOTE" ] && [ "$verdict" = RETRY ] && NOTE=""   # RETRY is a pass with a caveat: the first answers were not identical
  record R2b "$i" "$ord" "$ca" "$cb" "$retry" "$([ -z "$NOTE" ] && { [ "$verdict" = PASS ] && echo PASS || echo PASS-RETRY; } || echo FAIL)" "${NOTE#; }" "$p"; tidy "$p"
}
# ── R3a: a customer move and a STAFF move of the SAME booking at once: never two open rows, no deadlock ────────────────────────────────────────────────────
r3a() { local i=$1 ord=$2 p="r3a-$i-$ord-" NOTE="" A io no ca cb nok
  A=$(mk "${p}a@zzrace.test" 80 10:00 $T1 0); io=${A%%|*}; no=${A##*|}
  race "$TMP/o.a" "$TMP/o.b" "$ord" "$i" mkt "$(mkt "$no" "${p}a@zzrace.test" "$(K)" 81 13:00 $T1)" staff "$(staff "$io" 82 14:00 $T1)"
  ca=$(cls "$TMP/o.a"); cb=$(cls "$TMP/o.b")
  grep -q 40P01 "$TMP/o.a" "$TMP/o.b" && NOTE="$NOTE; deadlock 40P01 reached a caller"
  nok=0; [ "$ca" = OK ] && nok=$((nok+1)); [ "$cb" = OK ] && nok=$((nok+1)); [ "$nok" -ge 1 ] || NOTE="$NOTE; nobody moved it"
  want "open rows of the visit" 1 "$(openrows "$p")"; want "all rows (old + one per OK)" $((1 + nok)) "$(allrows "$p")"
  record R3a "$i" "$ord" "customer:$ca" "staff:$cb" "$([ "$nok" = 2 ] && echo 'both OK (one after the other)')" "$([ -z "$NOTE" ] && echo PASS || echo FAIL)" "${NOTE#; }" "$p"; tidy "$p"
}
# ── R3b / R3c: a staff move and a customer move of TWO bookings over the same two days (x and y = x + 1), opposite directions: no deadlock ───────────────────
#    R3b: staff x -> y (later), customer y -> x (earlier).   R3c: staff y -> x (EARLIER: the 528 case), customer x -> y.
r3x() { local race=$1 i=$2 ord=$3 p="$1-$i-$ord-" NOTE="" S C isn nc ca cb
  local sfrom=$([ "$race" = R3b ] && echo 90 || echo 91) sto=$([ "$race" = R3b ] && echo 91 || echo 90) cfrom=$([ "$race" = R3b ] && echo 91 || echo 90) cto=$([ "$race" = R3b ] && echo 90 || echo 91)
  S=$(mk "${p}s@zzrace.test" $sfrom 10:00 $T1 1); C=$(mk "${p}c@zzrace.test" $cfrom 11:00 $T2 0); isn=${S%%|*}; nc=${C##*|}
  race "$TMP/o.a" "$TMP/o.b" "$ord" "$i" staff "$(staff "$isn" $sto 13:00 $T1)" mkt "$(mkt "$nc" "${p}c@zzrace.test" "$(K)" $cto 13:00 $T2)"
  ca=$(cls "$TMP/o.a"); cb=$(cls "$TMP/o.b")
  grep -q 40P01 "$TMP/o.a" "$TMP/o.b" && NOTE="$NOTE; deadlock 40P01 reached a caller"
  want "open rows of the staff booking" 1 "$(openrows "${p}s")"; want "open rows of the customer's booking" 1 "$(openrows "${p}c")"
  want "rows of the staff booking" $([ "$ca" = OK ] && echo 2 || echo 1) "$(allrows "${p}s")"; want "rows of the customer's booking" $([ "$cb" = OK ] && echo 2 || echo 1) "$(allrows "${p}c")"
  record "$race" "$i" "$ord" "staff:$ca" "customer:$cb" "" "$([ -z "$NOTE" ] && echo PASS || echo FAIL)" "${NOTE#; }" "$p"; tidy "$p"
}

for race in $ONLY; do
  RACE=$race
  echo "== $race ($((ROUNDS * 2)) rounds: $ROUNDS per start order)"
  for ord in AB BA; do for i in $(seq 1 "$ROUNDS"); do
    case $race in R1) r1 "$i" "$ord";; R2) r2 "$i" "$ord";; R2b) r2b "$i" "$ord";; R3a) r3a "$i" "$ord";; R3b|R3c) r3x "$race" "$i" "$ord";; *) echo "unknown race $race"; exit 2;; esac
  done; done
done

echo; echo "RESULT TABLE  (overlap = the two calls' own start/end, database clock; rounds = ${ROUNDS} per start order)"
printf '%-5s %7s %10s %6s %6s %6s  %s\n' race rounds overlapped pass retry FAIL "avg / min overlap ms"
awk -F'\t' '{ r=$1; n[r]++; if ($6 == 1) { ov[r]++; s[r]+=$7; if (!(r in mn) || $7+0 < mn[r]) mn[r]=$7+0 }; if ($8 == "PASS" || $8 == "PASS-RETRY") ok[r]++; if ($8 == "PASS-RETRY") rt[r]++; if ($8 == "FAIL") bad[r]++ }
  END { for (r in n) printf "%-5s %7d %10d %6d %6d %6d  %.1f / %.1f\n", r, n[r], ov[r], ok[r]+0, rt[r]+0, bad[r]+0, (ov[r] ? s[r]/ov[r] : 0), mn[r]+0 }' "$RES" | sort
echo; echo "OUTCOMES (call a + call b, as each caller saw them; both start orders pooled):"
awk -F'\t' '{ o[$1 SUBSEP $4 " + " $5]++ } END { for (k in o) { split(k, a, SUBSEP); printf "  %-5s %-52s %d\n", a[1], a[2], o[k] } }' "$RES" | sort
echo; echo "ERRORS RAISED TO A CALLER (race, SQLSTATE, text, count):"; sort "$TMP/msgs" 2>/dev/null | uniq -c | sed 's/^ */  /'
echo; cut -f1,9 "$RES" | awk -F'\t' '$2 ~ /loser retry|retried/ { split($2, a, " \\| "); c[$1 " " a[1]]++ } END { for (k in c) printf "  %s  x%d\n", k, c[k] }' | sort
[ -z "${RESULTS_TSV:-}" ] || cp "$RES" "$RESULTS_TSV"
if [ -s "$TMP/failed" ]; then echo; echo "FAILED ROUNDS (evidence kept in $EVID):"; cat "$TMP/failed"; echo "reschedule races FAILED"; exit 1; fi
echo; echo "reschedule races PASSED"
