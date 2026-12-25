#!/usr/bin/env bash
# Kill-test 13: a mistake that has spread is undone in every machine that could have heard of it (docs/19).
#
# Four machines, each with one ordinary Python program that knows nothing of us (killtests/group). A shop charges three cards,
# and is told "paid" at once each time. It tells the warehouse, which asks the courier to come and tells the bookkeeper. The
# second card is really declined. By then three machines believe that all is paid. The fourth asked the warehouse something
# before any of this, and counts.
#
# A person says yes to the whole group with one line. The gateway is killed while its payments go out, and again when the bank
# has said no. Three machines go back by themselves, each to just before it could have heard, and the same processes go on with
# the truth. The fourth never stops.
#
# The judge: the shop, the warehouse and the bookkeeper run on this server too, plainly, where everybody waits for the true answers.
# In the end the three remember the same in both, and the bank and the courier have written down the same. Only the ids of the
# charges differ: a program keeps the one that we made up for a guess, and the true one stands in all that leaves.
#
# CALM=yes: nobody is killed. That is for the times that it takes.
#
# The gateway runs with the routes and the names that killtests/routes.sh gives this test.
CALM=${CALM:-}
TEST=13-a-group${CALM:+-calm}
source "$(dirname "$0")/lib.sh"
ORDERS='[{"order":1,"card":"4242424242424242"},{"order":2,"card":"4000000000000002"},{"order":3,"card":"4242424242424242"}]'
bank=$RESULTS/bank.jsonl plain=$RESULTS/plain.jsonl
for log in "$bank" "$plain"; do for kind in "" .again .declined .parcels; do : >"$log$kind"; done; done
running=()
node demo/payments.ts 9200 "$bank" 300 & running+=($!)
node demo/payments.ts 9250 "$plain" 20 & running+=($!)
trap 'kill "${running[@]}" 2>/dev/null || true' EXIT
stop() { # WHAT: with all that could tell why
    echo "$*" >&2
    undo ls >&2 || true
    for name in "${!now[@]}"; do echo "-- $name, ${now[$name]}:" >&2; inside "${now[$name]}" 'tail -n 30 /tmp/undo-relay.log /work/said' >&2 || true; done
    watched | tail -n 60 >&2
    exit 1
}
undo() { timeout "$(limit "$1")" sudo --preserve-env=VIRTAX_API,VIRTAX_API_KEY "$(command -v node)" src/cli.ts "$@"; }
socket=/var/lib/virtax/services/host/undo/operator.sock
lines_of() { wc -l <"$1" | tr -d ' '; }
heard() { cat "$bank" "$bank.declined" "$bank.parcels" | wc -l | tr -d ' '; }

declare -A now host first born
names=(shop warehouse books counter)
for name in "${names[@]}"; do
    host[$name]=$(sudo curl -s -m 5 --unix-socket "$socket" http://undo/guest | jq -r --arg name "$name-" '.guest.group // [] | .[] | select(startswith($name))')
    [ -n "${host[$name]}" ] || { echo "the gateway knows no $name: source killtests/routes.sh 13-a-group && infra/up.sh" >&2; exit 1; }
done
state() { inside "${now[$1]}" 'curl -s -m 5 http://127.0.0.1:8080/state'; }
until_state() { # NAME JQ-CONDITION: waits until the program's memory fits
    local said=
    for _ in $(seq 600); do
        said=$(state "$1" 2>/dev/null || true)
        if [ -n "$said" ] && jq -e "$2" >/dev/null 2>&1 <<<"$said"; then echo "$said"; return; fi
        sleep 0.1
    done
    echo "$1 never got to: $2. It says: $said" >&2
    return 1
}
where() { # who is who now, from the gateway: the last machine on each name's history that is open
    undo ls | awk -v host="$1" '$2 != "" && $1 ~ /^cp_/ { parent = ($4 == "after") ? $5 : ""; mine[$1] = (parent == "") ? index($0, "called " host) > 0 : mine[parent]; if (mine[$1] && $2 == "open") machine = $3 } END { print machine }'
}
# What a program remembers, without what differs in any two runs: the id that it drew at its start, and which id the bank gave.
remembered() { jq -cS 'del(.born, .count, .longest_pause_ms) | walk(if type == "object" and has("charge") then .charge = (.charge != null) else . end)'; }
# Each order, and whether the parcel names the charge of that same order.
companies() { # LOG
    jq -cs '[.[].order]' "$1"; jq -cs '[.[].order]' "$1.declined"
    jq -cs --slurpfile charges "$1" 'map({order, its_own_charge: (. as $parcel | any($charges[]; .id == $parcel.charge and .order == $parcel.order))})' "$1.parcels"
}

say "the same programs without us: everybody waits for the true answers"
here=http://127.0.0.1
python3 killtests/group/books.py 9263 & running+=($!)
COURIER=$here:9250 BOOKS=$here:9263 python3 killtests/group/warehouse.py 9262 & running+=($!)
listens() { # PORT: waits until something does
    for _ in $(seq 100); do (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null && return; sleep 0.1; done
    echo "nothing listens on port $1" >&2
    return 1
}
for port in 9200 9250 9262 9263; do listens "$port"; done
BANK=$here:9250 WAREHOUSE=$here:9262 python3 killtests/group/shop.py 9261 "$ORDERS" & running+=($!)
for _ in $(seq 100); do [ "$(curl -s "$here:9261/state" | jq '.orders | length')" = 3 ] && break; sleep 0.1; done
for at in shop:9261 warehouse:9262 books:9263; do curl -s "$here:${at#*:}/state" | remembered >"$RESULTS/${at%:*}.plain.states"; done
companies "$plain" >"$RESULTS/companies.plain.states"
cat "$RESULTS"/*.plain.states
check "without us, order 2 is declined and the others get a parcel" '[1,3] [2] [1,3]' "$(jq -cs '[.[].order]' "$plain") $(jq -cs '[.[].order]' "$plain.declined") $(jq -cs '[.[].order]' "$plain.parcels")"

say "four machines, and in each a program that calls the others by their names"
start() { undo start "$1" docker.io/library/python:3.13 --as "${host[$1]}" -- sleep infinity >"$RESULTS/$1.machine"; }
start shop # it fetches the image, which the others then have
starts=()
for name in warehouse books counter; do start "$name" & starts+=($!); done
for each in "${starts[@]}"; do wait "$each"; done
for name in "${names[@]}"; do now[$name]=$(cat "$RESULTS/$name.machine") first[$name]=$(cat "$RESULTS/$name.machine"); done
run() { # NAME [ARGUMENT]
    inside "${now[$1]}" 'mkdir -p /work'
    for file in common "$1"; do vx machine fs write "${now[$1]}" "/work/$file.py" <"killtests/group/$file.py" >/dev/null; done
    [ -z "${2:-}" ] || vx machine fs write "${now[$1]}" /work/given <<<"$2" >/dev/null
    inside "${now[$1]}" "touch /work/given; cd /work; BANK=https://api.payments.example COURIER=https://api.shipping.example WAREHOUSE=https://${host[warehouse]} BOOKS=https://${host[books]} \
        nohup python $1.py 8080 \"\$(cat given)\" >said 2>&1 &"
    until_state "$1" .born >/dev/null || stop "$1 did not start"
}
run books
run warehouse
run counter
check "the counter has asked the warehouse, before anything is guessed" 10 "$(state counter | jq .left)"
began=$(now_ms)
run shop "$ORDERS"
until_state shop '.orders | length == 3' >/dev/null || stop "the shop did not get through its orders"
spread_ms=$(($(now_ms) - began))
for name in "${names[@]}"; do born[$name]=$(state "$name" | jq -r .born); done
check "three machines believe that every order is paid" "3 3 3" \
    "$(state shop | jq '[.orders[] | select(.status == "paid")] | length') $(state warehouse | jq '[.heard[] | select(.status == "paid")] | length') $(state books | jq .paid)"
check "and nobody outside has heard anything" 0 "$(heard)"
check "the counter was not saved" 0 "$(watched | grep -c "^.*${first[counter]} was saved" || true)"
hold

say "one yes for all of them$([ -n "$CALM" ] || echo ", and the gateway is killed while the payments go out")"
yes_to_all() { # FILE: saves who has asked for something since its last save, and leaves the line to type in FILE
    undo review --group --json >"$1.json"
    for machine in $(jq -r '.machines[] | select(.unsaved | length > 0) | .machine' "$1.json"); do
        for _ in $(seq 20); do undo checkpoint "$machine" yes >/dev/null 2>"$1.save" && break; cat "$1.save" >&2; sleep 0.5; done
    done
    undo review --group >"$1"
    tail -n 1 "$1" >"$1.line"
    grep -q '^undo commit ' "$1.line"
}
yes_to_all "$RESULTS/first" || stop "there is no line to type: $(cat "$RESULTS/first")"
grep ' waits for ' "$RESULTS/first" || true
cat "$RESULTS/first.line"
holds "the parcels wait for guesses of the shop" grep -q " waits for .* of ${host[shop]} .*nobody has said yes to it yet" "$RESULTS/first"
count_before=$(state counter | jq .count)
eval "$(cat "$RESULTS/first.line")" >"$RESULTS/commit.said" 2>&1 &
commit=$!
until [ "$(lines_of "$bank")" -ge 1 ]; do
    kill -0 "$commit" 2>/dev/null || stop "the commit ended early: $(cat "$RESULTS/commit.said")"
    sleep 0.02
done
if [ -z "$CALM" ]; then
    sudo pkill -KILL -u virtax-undo
    status=0; wait "$commit" || status=$?
    holds "the commit command noticed, and claims nothing" grep -q 'we cannot say whether this was committed' "$RESULTS/commit.said"
fi
for _ in $(seq 600); do [ "$(lines_of "$bank.declined")" -ge 1 ] && break; sleep 0.02; done
[ "$(lines_of "$bank.declined")" -ge 1 ] || stop "the bank was never asked for order 2"
declined=$(($(now_ms) + 300)) # it takes the bank 0.3 s to answer
if [ -z "$CALM" ]; then
    sleep 0.5
    sudo pkill -KILL -u virtax-undo # which fails if there was nothing to kill
else
    status=0; wait "$commit" || status=$?
    holds "the commit command says that the guess was wrong, and that others go back too" grep -q 'was guessed wrong.*Every other machine that could have heard of it goes back too' "$RESULTS/commit.said"
fi

say "the bank says no to order 2, and nobody runs a command"
for name in shop warehouse books; do
    for _ in $(seq 600); do
        machine=$(where "${host[$name]}" 2>/dev/null || true)
        [ -n "$machine" ] && [ "$machine" != "${first[$name]}" ] && break
        sleep 0.1
    done
    [ -n "$machine" ] && [ "$machine" != "${first[$name]}" ] || stop "$name did not go back"
    now[$name]=$machine
done
for name in shop warehouse books; do until_state "$name" .born >/dev/null || stop "the $name that went back does not answer"; done
all_back_ms=$(($(now_ms) - declined))
until_state shop '(.orders | length == 3) and .orders[1].status == "declined"' >/dev/null || stop "the shop was not told the truth"
check "the counter is the same machine" "${first[counter]}" "$(where "${host[counter]}")"
for name in "${names[@]}"; do check "in $name it is the same process" "${born[$name]}" "$(state "$name" | jq -r .born)"; done
ledger=$(sudo curl -s -m 5 --unix-socket "$socket" http://undo/ledger)
undone() { jq --arg machine "$1" '[.segments[] | select(.undone and .machine == $machine)] | length' <<<"$ledger"; }
check "each of the three went back once, and the counter never" "1 1 1, then 0 0 0, and 0" \
    "$(undone "${first[shop]}") $(undone "${first[warehouse]}") $(undone "${first[books]}"), then $(undone "${now[shop]}") $(undone "${now[warehouse]}") $(undone "${now[books]}"), and $(undone "${first[counter]}")"
check "no parcel has left for order 2, or for what came after it" '[1]' "$(jq -cs '[.[].order]' "$bank.parcels")"
hold

say "a person looks again, and says yes to the rest"
yes_to_all "$RESULTS/second" || stop "there is no line to type: $(cat "$RESULTS/second")"
check "nothing of order 2 is in it" 0 "$(undo review --group --json | jq '[.machines[].releases[] | select(.body | fromjson | .order == 2)] | length')"
status=0; eval "$(cat "$RESULTS/second.line")" >"$RESULTS/commit.said" 2>&1 || status=$?
[ "$status" = 0 ] || cat "$RESULTS/commit.said"
check "all of it is sent" 0 "$status"

say "the end is the one that everybody would have come to by waiting"
for name in shop warehouse books; do
    state "$name" | remembered >"$RESULTS/$name.group.states"
    check "$name remembers the same" "$(cat "$RESULTS/$name.plain.states")" "$(cat "$RESULTS/$name.group.states")"
done
ids=$(for name in shop warehouse books; do state "$name" | jq -c '[.. | objects | select(has("charge")) | [.order, .charge]]'; done | sort -u)
check "and all three know each charge by the same id" "1 3" "$(wc -l <<<"$ids" | tr -d ' ') $(jq 'length' <<<"$ids" | head -n 1)"
companies "$bank" >"$RESULTS/companies.group.states"
check "the bank and the courier have written down the same" "$(cat "$RESULTS/companies.plain.states")" "$(cat "$RESULTS/companies.group.states")"
check "no id that we made up ever left" 0 "$(cat "$bank" "$bank.declined" "$bank.parcels" "$bank.again" | grep -c undoid || true)"
holds "of the requests in doubt at the kills, at most one each was asked for again" test "$(lines_of "$bank.again")" -le "$([ -z "$CALM" ] && echo 2 || echo 0)"
counter=$(state counter)
holds "the counter never went down: $count_before, then $(jq .count <<<"$counter")" test "$(jq .count <<<"$counter")" -gt "$count_before"
# An undo that a kill cut short is finished ten seconds later. Until then an old machine may still be there.
for _ in $(seq 60); do
    left=$(sudo curl -s -m 5 --unix-socket "$socket" http://undo/guesses)
    [ "$left" = '{"save":[],"rewind":[],"finish":[],"gated":[]}' ] && break
    sleep 0.5
done
check "nobody goes back any more, no gate is closed, and no undo is unfinished" '{"save":[],"rewind":[],"finish":[],"gated":[]}' "$left"
machines=$(vx machine list --json | jq -r '.machines[].id')
check "the three old machines are gone, and the four of now are there" "0 4" \
    "$(grep -cxF -e "${first[shop]}" -e "${first[warehouse]}" -e "${first[books]}" <<<"$machines" || true) $(grep -cxF -e "${now[shop]}" -e "${now[warehouse]}" -e "${now[books]}" -e "${now[counter]}" <<<"$machines" || true)"
watched | sed -n 's/.*was guessed wrong: .* in \([0-9]*\) ms$/\1/p' >"$RESULTS/rewinds"
watched | sed -n 's/.*while a program waited, in \([0-9]*\) ms$/\1/p' >"$RESULTS/saves"

finish "$(jq -n --argjson spread "$spread_ms" --argjson back "$all_back_ms" --argjson rewind "$([ -s "$RESULTS/rewinds" ] && median <"$RESULTS/rewinds" || echo null)" --argjson saves "$(lines_of "$RESULTS/saves")" --argjson save "$(median <"$RESULTS/saves")" --argjson pause "$(jq .longest_pause_ms <<<"$counter")" \
    '{machines:4,went_back:3,three_orders_on_guesses_ms:$spread,saves_for_a_guess:$saves,save_ms_median:$save,rewind_ms_median:$rewind,from_the_no_until_all_three_answer_again_ms:$back,longest_pause_of_the_fourth_ms:$pause}')"
