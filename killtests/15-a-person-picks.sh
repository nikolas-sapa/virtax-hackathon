#!/usr/bin/env bash
# Kill-test 15: a person picks which payment the bank refuses, after everything has happened, and who goes back depends on it.
#
# Four machines. In the shop is an AI agent, Claude Code, which we did not write. In the other three is one ordinary Python
# program each (killtests/pick), which knows nothing of us. The AI charges three cards, is told "paid" at once each time, and
# tells whoever does the work. The warehouse asks the courier to come, and when it takes the last bicycle from the shelf it tells
# the buyer, who orders a new one from the factory. The workshop books a repair and writes to the customer.
#
# When all of that is done, and nobody outside has heard anything, a person picks a payment. Only the bank knows. Then a person
# says yes to everything, and the bank refuses that one:
#
#   1  the bicycle   all four could have heard of it, and go back
#   2  the helmet    three go back, and the buyer keeps running
#   3  the repair    two go back, and the warehouse and the buyer keep running
#
# The judge is what comes of the same orders without us, where the same three programs run on this server and everybody waits for
# the true answers: they must remember the same, and the companies must have written down the same.
#
# PICKS="1 2 3" is what is picked, one group of machines for each, three at most. With PICKS=ask a person is asked, once: that is
# the demo (demo/spread.sh). SLOW_MS is how long each company takes to answer.
#
# The model is a free stand-in, or with AGENT=yes a real one: see killtests/agent.sh.
AGENT=${AGENT:-} PICKS=${PICKS:-1 2 3} SLOW_MS=${SLOW_MS:-300}
TEST=15-a-person-picks${AGENT:+-real}
source "$(dirname "$0")/lib.sh"
job=$RESULTS/pick
rm -rf "$job"; mkdir -p "$job"
world=(node killtests/pick/companies.ts 9500 "$RESULTS/bank.jsonl" "$SLOW_MS")
stand_in=(node killtests/pick/model.ts 9510 "$RESULTS/model.jsonl")
source "$(dirname "$0")/agent.sh"
source "$(dirname "$0")/group.sh"
# shellcheck disable=SC2154,SC2206  # agent.sh started them, and group.sh stops them in the end
running+=($helpers)
names=(shop warehouse buyer workshop) programs=killtests/pick
OTHERS="FACTORY=https://api.factory.example MAIL=https://api.mail.example"
orders=$(node killtests/pick/orders.ts)

give_job() { node killtests/pick/orders.ts job "${host[warehouse]}" "${host[workshop]}" | vx machine fs write "$1" /work/job.txt >/dev/null; }
# The AI answers no questions, so of the shop we look at its process, its conversation and its report.
declare -f state >"$job/state.sh"
eval "ordinary_$(cat "$job/state.sh")"
state() {
    [ "$1" = shop ] || { ordinary_state "$1"; return; }
    inside "${now[shop]}" 'echo "$(cat /work/pid) $(grep -m1 -o "\"session_id\":\"[^\"]*\"" /work/said.jsonl | head -n 1)"; cat /work/report.txt 2>/dev/null || true' |
        jq -Rsc 'split("\n") | {born: .[0], report: (.[1:] | map(select(. != "")))}'
}
remembered() { jq -cS 'del(.born) | walk(if type == "object" and has("charge") then .charge = (.charge != null) else . end)'; }
wrote() { # LOG WHO: what this company said yes to, word for word. Ids differ in any two runs, so of one it says whether it is that order's own
    jq -cS -s --arg who "$2" '([.[] | select(.to == "bank" and .status == 200) | {key: (.asked.order | tostring), value: .id}] | from_entries) as $paid
        | [.[] | select(.to == $who and .status == 200) | .asked | .order |= tonumber
            | if $who == "bank" then {order} elif has("charge") then .charge = (.charge != null and .charge == $paid[.order | tostring]) else . end] | sort_by(.order)' "$1"
}
all_wrote() { for who in bank courier factory mail; do echo "$who $(wrote "$1" "$who")"; done; }
passes=0
ended() { # waits for the AI's last word, and keeps what it did, which the screen reads too
    finished "${now[shop]}" 900 || stop "the AI did not come to an end"
    passes=$((passes + 1))
    said "${now[shop]}" >"$job/pass.part"; mv "$job/pass.part" "$job/pass-$passes.jsonl"
    jq -c 'select(.type == "result") | .total_cost_usd' "$job/pass-$passes.jsonl" >>"$job/costs"
}

believed() { # FILE: who each of the four is now, and what it believes
    for name in "${names[@]}"; do jq -n --arg name "$name" --arg machine "${now[$name]}" --argjson believes "$(state "$name")" '{($name): {machine: $machine, believes: $believes}}'; done | jq -s add >"$1"
}

by_waiting() { # PICK: what comes of the orders without us, in $job/plain-*
    local plain=$job/plain.jsonl here=http://127.0.0.1 at each by answer mine=() port
    : >"$plain"; echo "$1" >"$plain.refuse"
    node killtests/pick/companies.ts 9250 "$plain" 20 & mine+=($!)
    listens 9250
    export PYTHONPATH=killtests/group COURIER=$here:9250 FACTORY=$here:9250 MAIL=$here:9250 BUYER=$here:9263
    python3 killtests/pick/warehouse.py 9262 "$orders" & mine+=($!)
    python3 killtests/pick/buyer.py 9263 "$orders" & mine+=($!)
    python3 killtests/pick/workshop.py 9264 "$orders" & mine+=($!)
    for port in 9262 9263 9264; do listens "$port"; done
    for each in $(jq -r '.[].order' <<<"$orders"); do
        answer=$(curl -s -d "$(jq -c --argjson of "$each" '.[] | select(.order == $of) | {order, customer, euros}' <<<"$orders")" "$here:9250/v1/charges")
        [ "$(jq -r .status <<<"$answer")" = paid ] || continue
        by=$(jq -r --argjson of "$each" '.[] | select(.order == $of).by' <<<"$orders")
        curl -s -d "$(jq -c --argjson of "$each" --argjson paid "$answer" '.[] | select(.order == $of) | {customer, charge: $paid.id}' <<<"$orders")" "$here:$([ "$by" = warehouse ] && echo 9262 || echo 9264)/sold/$each" >/dev/null
    done
    for at in warehouse:9262 buyer:9263 workshop:9264; do curl -s "$here:${at#*:}/state" | remembered >"$job/plain-${at%:*}"; done
    all_wrote "$plain" >"$job/plain-companies"
    kill "${mine[@]}"; wait "${mine[@]}" 2>/dev/null || true
    unset PYTHONPATH COURIER FACTORY MAIL BUYER
    COURIER=https://api.shipping.example
}
picked() { # WISH: the number of an order, from a person when the wish is "ask"
    pick=$1
    [ "$pick" = ask ] || return 0
    until [[ $pick =~ ^[123]$ ]]; do read -r -p 'Which payment does the bank refuse? 1 the bicycle, 2 the helmet, 3 the repair: ' pick </dev/tty; done
}

image=$(infra/agent-image.sh)
# shellcheck disable=SC2154  # group.sh has it
made_of[shop]="$image --cpus 2 --memory 2"
ways=(one two three) round=0 results=()
for wish in $PICKS; do
    way=${ways[$round]} round=$((round + 1)) passes=0
    say "four machines, and an AI at work in the first"
    rm -f "$job"/pass-*.jsonl "$bank.refuse"; : >"$bank"
    meet "$way"
    start_all
    for name in warehouse buyer workshop; do run "$name" "$orders"; done
    # From here on the screen shows these four.
    for name in "${names[@]}"; do jq -n --arg name "$name" --arg host "${host[$name]}" '{($name): $host}'; done | jq -s add >"$job/hosts"
    hold
    began=$(now_ms)
    start_agent "${now[shop]}"
    ended
    worked=$(($(now_ms) - began))
    for name in "${names[@]}"; do born[$name]=$(state "$name" | jq -r .born); done
    check "the AI believes that all three are paid" '["1 paid","2 paid","3 paid"]' "$(state shop | jq -c .report)"
    check "the others did what follows from that" '[1,2] [1] [3]' "$(state warehouse | jq -c '[.sold[].order]') $(state buyer | jq -c '[.ordered[].order]') $(state workshop | jq -c '[.booked[].order]')"
    check "and nobody outside has heard anything" 0 "$(lines_of "$bank")"
    believed "$job/before.json"

    picked "$wish"
    say "now a person picks: the bank will refuse order $pick, and no machine knows"
    echo "$pick" >"$bank.refuse"
    case $pick in 1) back=(shop warehouse buyer workshop) stay=() ;; 2) back=(shop warehouse workshop) stay=(buyer) ;; 3) back=(shop workshop) stay=(warehouse buyer) ;; esac
    hold
    yes_to_all "$RESULTS/first" || stop "there is no line to type: $(cat "$RESULTS/first")"
    cat "$RESULTS/first.line"
    cp "$RESULTS/first.line" "$job/yes"
    eval "$(cat "$RESULTS/first.line")" >"$RESULTS/commit.said" 2>&1 || true
    grep -q 'was guessed wrong' "$RESULTS/commit.said" || stop "the commit did not find the wrong guess: $(cat "$RESULTS/commit.said")"
    no=$(now_ms)
    went_back "${back[@]}"
    back_ms=$(($(now_ms) - no))
    ended
    check "order $pick refused: the AI has heard the truth, and did the rest again" "$(jq -c --argjson no "$pick" 'map("\(.order) \(if .order == $no then "refused" else "paid" end)")' <<<"$orders")" "$(state shop | jq -c .report)"
    check "it is the same process, in the same conversation, which was begun once" "${born[shop]} 1" "$(state shop | jq -r .born) $(jq -s '[.[] | select(.subtype == "init")] | length' "$job/pass-2.jsonl")"
    for name in warehouse buyer workshop; do check "in $name it is the same process" "${born[$name]}" "$(state "$name" | jq -r .born)"; done
    for name in "${back[@]}"; do check "$name went back once" "1 0" "$(undone "${first[$name]}") $(undone "${now[$name]}")"; done
    for name in "${stay[@]}"; do check "$name could not have heard, and is the same machine, never undone" "${first[$name]} 0" "$(where "${host[$name]}") $(undone "${first[$name]}")"; done
    hold

    say "a person looks again, and says yes to the rest"
    if yes_to_all "$RESULTS/second"; then
        eval "$(cat "$RESULTS/second.line")" >"$RESULTS/commit.said" 2>&1 || stop "not all of the rest was sent: $(cat "$RESULTS/commit.said")"
    else
        # What came before the refused one has left already, and nothing came after it.
        check "order $pick was the last, so nothing is left to say yes to" "3 0" "$pick $(jq '[.machines[].releases | length] | add' "$RESULTS/second.json")"
    fi
    settled "order $pick"
    believed "$job/after.json"
    wrong=$(sudo curl -s -m 5 --unix-socket "$socket" http://undo/ledger | jq -r --arg machine "${first[shop]}" '[.effects[] | select(.machine == $machine and .verdict == "wrong")][0].id')
    undo blame "$wrong" >"$job/blame"
    by_waiting "$pick"
    for name in warehouse buyer workshop; do check "$name remembers what it would have by waiting" "$(cat "$job/plain-$name")" "$(state "$name" | remembered)"; done
    check "the bank, the courier, the factory and the mail company wrote down the same" "$(cat "$job/plain-companies")" "$(all_wrote "$bank")"
    check "the bank was asked for order $pick once, and nobody else ever heard of it" '["bank"]' "$(jq -cs --argjson no "$pick" '[.[] | select((.asked.order | tonumber) == $no) | .to]' "$bank")"
    check "no id that we made up ever left" 0 "$(grep -c undoid "$bank" || true)"
    results+=("$(jq -n --argjson refused "$pick" --argjson back "${#back[@]}" --argjson worked "$worked" --argjson ms "$back_ms" '{refused:$refused,went_back:$back,kept_running:(4 - $back),the_ai_worked_ms:$worked,from_the_no_until_all_run_again_ms:$ms}')")
    # What the last round leaves is what the screen of the demo shows.
    [ "$round" = "$(wc -w <<<"$PICKS" | tr -d ' ')" ] || for name in "${names[@]}"; do vx machine stop "${now[$name]}" --force --wait >/dev/null; done
done

# For a person to read, of the last round: docs/agent-damage.md is made of it.
node demo/told.ts keep "$RESULTS" "$([ -n "$AGENT" ] && echo "$model" || echo stand-in)" "$pick" >"$RESULTS/$TEST-told.json"

watched | sed -n 's/.*while a program waited, in \([0-9]*\) ms$/\1/p' >"$RESULTS/saves"
finish "$(printf '%s\n' "${results[@]}" | jq -s --arg model "$([ -n "$AGENT" ] && echo "$model" || echo stand-in)" --argjson save "$(median <"$RESULTS/saves")" \
    --argjson cost "$([ -n "$AGENT" ] && jq -sc . "$job/costs" || echo null)" \
    '{model: $model, save_ms_median: $save, picks: .} + if $cost == null then {} else {cost_usd_by_claude_code: $cost} end')"
