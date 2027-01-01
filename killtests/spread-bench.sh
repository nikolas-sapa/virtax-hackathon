#!/usr/bin/env bash
# The spread benchmark (issue 139): a lie spreads from the shop to N machines, one after the other, and every machine
# that could have heard of it goes back, memory included. The one that could not have heard never stops. It is
# kill-test 13 as a chain of any length: the shop charges one card that the bank really declines, the gateway guesses
# "paid", and the news runs down the chain before anybody says yes.
#
#   BENCH_N=4 killtests/spread-bench.sh
#
# BENCH_N says how many machines hear the lie, and BENCH_QUIET (1 by default) how many never hear anything. The
# group (shop, N hearers, the rest that never hear) must be in the
# gateway already: source killtests/routes.sh spread-bench and infra/up.sh first, as the workflow does.
#
# Per N it measures, from the bank's no: when every machine was put back (each one's own time too), when every
# program answers again, and when the truth has reached the last of the chain. It writes
# .results/spread-bench-N<N>.json. There is no kill here, and no model: the number is of the un-telling itself.
#
# Not named like a kill-test on purpose: ./bench.sh runs every killtests/[0-9]*.sh, and this one needs BENCH_N.
set -euo pipefail
N=${BENCH_N:?BENCH_N says how many machines hear the lie}
Q=${BENCH_QUIET:-1} # how many never hear anything: the rest of the fleet, which keeps running
TEST=spread-bench-N$N
source "$(dirname "$0")/lib.sh"
source "$(dirname "$0")/group.sh"
names=(shop)
for i in $(seq "$N"); do names+=(h$i); done
for i in $(seq "$Q"); do names+=(q$i); done
hearers=("${names[@]:1:$N}")
quiet=("${names[@]:$((N + 1)):$Q}")
bank=$RESULTS/bank.jsonl

# The gateway's names for this run's group, such as h7-1767233412.internal. The suffix is the run's, and only the
# gateway knows it; the shop's name says it.
meet() {
    local listed name want
    listed=$(sudo curl -s -m 5 --unix-socket "$socket" http://undo/guest | jq -r '.guest.group // [] | .[]')
    host[shop]=$(grep '^shop-[0-9]*\.internal$' <<<"$listed" | head -1)
    [ -n "${host[shop]}" ] || { echo "the gateway knows no shop-*.internal: source killtests/routes.sh spread-bench && infra/up.sh" >&2; exit 1; }
    suffix=${host[shop]#shop-}; suffix=${suffix%.internal}
    for name in "${names[@]:1}"; do
        want="$name-$suffix.internal"
        host[$name]=$(grep -Fx "$want" <<<"$listed" || true)
        [ -n "${host[$name]}" ] || { echo "the gateway knows no $want" >&2; exit 1; }
    done
}

start_one() { # NAME: a machine from nothing, with Python in it
    undo start "$1" "$(infra/image.sh library/python:3.13)" --as "${host[$1]}" -- sleep infinity >"$RESULTS/$1.machine"
    now[$1]=$(cat "$RESULTS/$1.machine") first[$1]=$(cat "$RESULTS/$1.machine")
}

start_fleet() {
    local name
    local -a starts=()
    start_one shop # it fetches the image, which the others then have
    for name in "${names[@]:1}"; do
        start_one "$name" & starts+=($!)
        while [ "${#starts[@]}" -ge 8 ]; do
            wait "${starts[0]}"
            starts=("${starts[@]:1}")
        done
    done
    for each in "${starts[@]}"; do wait "$each"; done
    # The starts ran in subshells: what machine each began as comes from the files, here in this shell.
    for name in "${names[@]}"; do
        now[$name]=$(cat "$RESULTS/$name.machine") first[$name]=$(cat "$RESULTS/$name.machine")
    done
}

# NAME PROGRAM ENVS: writes the program into the machine of now and starts it. Each listens on 8080, as the group says.
start_program() {
    local name=$1 program=$2 envs=$3
    inside "${now[$name]}" 'mkdir -p /work'
    vx machine fs write "${now[$name]}" /work/common.py <killtests/group/common.py >/dev/null
    vx machine fs write "${now[$name]}" /work/main.py <"$program" >/dev/null
    inside "${now[$name]}" "cd /work; $envs nohup python main.py 8080 >said 2>&1 &"
    until_state "$name" .born >/dev/null || stop "$1 did not start"
}

# T0: when the bank's no reached the gateway. The bank holds every answer for 300 ms first, as in kill-test 13.
T0=0

# NAME: one look at the machine of now, which the ledger already replaced. When its program answers, write the ms
# since T0. The program that answers has the born it drew at its start, out of the memory that came back.
probe() {
    local said
    said=$(state "$1" 2>/dev/null || true)
    [ -n "$said" ] || return 1
    echo $((($(now_ms) - T0))) >"$RESULTS/$1.answered"
}

# NAME…: as each machine is put back and its program answers again, writes .results/NAME.answered, in ms since T0.
# The ledger is read once per round: a machine is back when another machine is in its place, as kill-test 13's
# went_back sees it. The program of each is asked, a few at a time, until every one has answered.
back_at() {
    local listed machine name missing
    local -a asked=()
    for name in "$@"; do rm -f "$RESULTS/$name.answered"; done
    for _ in $(seq 1200); do
        listed=$(undo ls 2>/dev/null || true)
        missing=
        asked=()
        for name in "$@"; do
            if [ -f "$RESULTS/$name.answered" ]; then continue; fi
            missing+=" $name"
            machine=$(machine_of "${host[$name]}" <<<"$listed")
            if [ -n "$machine" ] && [ "$machine" != "${first[$name]}" ]; then
                now[$name]=$machine
                probe "$name" & asked+=($!)
            fi
            while [ "${#asked[@]}" -ge 16 ]; do
                wait "${asked[0]}" 2>/dev/null || true
                asked=("${asked[@]:1}")
            done
        done
        for each in "${asked[@]}"; do wait "$each" 2>/dev/null || true; done
        [ -n "$missing" ] || return 0
        sleep 0.1
    done
    stop "did not go back, or never answered again:$missing"
}

# FILE: every machine that has unsaved work is saved, one after the other, and the line to type is left in FILE.line.
# This is the fan-out of the saves: what it costs grows with the fleet (issue 144).
fan_out() { # FILE
    local machine
    : >"$1.saves"
    undo review --group --json >"$1.json"
    jq -r '.machines[] | select(.unsaved | length > 0) | .machine' "$1.json" >"$1.unsaved"
    while read -r machine; do
        for _ in $(seq 20); do
            undo checkpoint "$machine" yes 2>"$1.save" >/dev/null && break
            sleep 0.5
        done
        sed -n 's/^saved in \([0-9]*\) ms$/\1/p' "$1.save" >>"$1.saves"
    done <"$1.unsaved"
    undo review --group >"$1"
    tail -n 1 "$1" >"$1.line"
    grep -q '^undo commit ' "$1.line"
}

say "$((N + Q + 1)) machines: a shop, $N in the chain, and $Q that never hear anything"
companies_at 9200 "$bank" 300
meet
start_fleet
for i in $(seq "$N"); do
    if [ "$i" -lt "$N" ]; then next="https://${host[h$((i + 1))]}"; else next=""; fi
    start_program "h$i" killtests/bench/relay.py "NEXT=$next"
done
for i in $(seq "$Q"); do start_program "q$i" killtests/bench/quiet.py ""; done
began=$(now_ms)
start_program shop killtests/bench/shop.py "BANK=https://api.payments.example NEXT=https://${host[h1]}"
until_state "h$N" '.heard | length == 1' >/dev/null || stop "the lie never reached the last of the chain"
spread_ms=$(($(now_ms) - began))
for name in "${hearers[@]}"; do
    check "$name believes what it was told" '"paid"' "$(state "$name" | jq -c '.heard[0].status')"
done
# What each program drew at its start, out of its memory: a machine that goes back and says the same drew it again
# out of the memory that came back. A program started again draws another.
for name in "${names[@]}"; do born[$name]=$(state "$name" | jq -r .born); done

say "a yes for the group: every machine that asks for a save is saved, one after the other"
hold
fan_out "$RESULTS/first"
# The saves fan out over the fleet as the lie spreads: one before each machine hears what carries a guess. What
# they cost is in the watcher's journal, as in kill-test 14.
watched | sed -n 's/.*while a program waited, in \([0-9]*\) ms$/\1/p' >"$RESULTS/fanout.saves"
saves=$(wc -l <"$RESULTS/fanout.saves" | tr -d ' ')
save_median=$(median <"$RESULTS/fanout.saves")
save_slowest=$(sort -n "$RESULTS/fanout.saves" | tail -1)
count_before=$(state "${quiet[0]}" | jq .count)
guessed_id=$(state shop | jq -r '.orders[0].charge')

say "the commit finds the wrong guess, and the un-telling begins"
eval "$(cat "$RESULTS/first.line")" >"$RESULTS/commit.said" 2>&1 &
commit=$!
until [ "$(lines_of "$bank.declined")" -ge 1 ]; do
    kill -0 "$commit" 2>/dev/null || stop "the commit ended early: $(cat "$RESULTS/commit.said")"
    sleep 0.02
done
declined=$(($(now_ms) + 300)) # the bank takes 0.3 s to answer
T0=$declined
status=0; wait "$commit" || status=$?
holds "the commit command says the guess was wrong, and the others go back too" grep -q 'was guessed wrong' "$RESULTS/commit.said"

say "every machine that could have heard goes back, all at the same time"
back_at shop "${hearers[@]}"
all_answered_ms=$(( $(now_ms) - T0 ))
until_state shop '.orders[0].status == "declined"' >/dev/null || stop "the shop was not told the truth"
until_state "h$N" '.heard[0].status == "declined"' >/dev/null || stop "the truth never reached the last of the chain"
truth_ms=$(( $(now_ms) - T0 ))
check "the shop has the truth now, and the id of the guess is gone from its memory" "declined gone" \
    "$(state shop | jq -r '.orders[0].status') $(state shop | jq -r --arg g "$guessed_id" 'if .orders[0].charge == $g then "present" else "gone" end')"
for name in shop "${hearers[@]}"; do
    check "$name went back once" 1 "$(undone "${first[$name]}")"
    check "$name says what it drew at its start: the memory came back" "${born[$name]}" "$(state "$name" | jq -r .born)"
done
for name in "${quiet[@]}"; do
    check "$name is the same machine, and drew the same" "${first[$name]} ${born[$name]}" \
        "$(where "${host[$name]}") $(state "$name" | jq -r .born)"
    holds "$name never stopped counting" test "$(state "$name" | jq .count)" -gt "$count_before"
    check "no machine that could not have heard was saved: $name" 0 "$(watched | grep -c "${first[$name]} was saved" || true)"
done
check "the bank saw the one charge, said no once, and was asked nothing twice" "1 0 0" \
    "$(lines_of "$bank.declined") $(lines_of "$bank") $(lines_of "$bank.again")"
check "no id that we made up ever left" 0 "$(cat "$bank" "$bank.declined" "$bank.again" | grep -c undoid || true)"
settled

# Per machine: the ms since the no at which it was back and its program answered again.
per=$(for name in shop "${hearers[@]}"; do
    jq -n --arg name "$name" --argjson ms "$(cat "$RESULTS/$name.answered")" '{($name): $ms}'
done | jq -s 'add')
slowest=$(jq '[.[]] | max' <<<"$per")
quiet_ms=$(state "${quiet[0]}" | jq .longest_pause_ms)
finish "$(jq -n --argjson n "$N" --argjson q "$Q" --argjson spread "$spread_ms" --argjson saves "$saves" \
    --argjson savemedian "$save_median" --argjson saveslowest "$save_slowest" \
    --argjson untell "$all_answered_ms" --argjson truth "$truth_ms" --argjson rewound "$((N + 1))" --argjson untouched "$Q" \
    --argjson slowest "$slowest" --argjson per "$per" --argjson quietpause "$quiet_ms" \
    '{n:$n, machines:($n+$q+1), lie_spread_ms:$spread, checkpoint_saves:$saves, checkpoint_save_ms_median:$savemedian,
      checkpoint_save_ms_slowest:$saveslowest,
      untell_ms:$untell, truth_reaches_last_ms:$truth, machines_rewound:$rewound, machines_untouched:$untouched,
      slowest_rewind_ms:$slowest, untouched_longest_pause_ms:$quietpause, per_machine_rewind_ms:$per}')"
# For issue 144: the fleet is this bench at BENCH_N=100, with BENCH_QUIET for the machines that never hear.
