#!/usr/bin/env bash
# Kill-test 14: the same mistake, handled in three ways (issue #99). It is the group of kill-test 13: a shop charges three cards
# and is told "paid" at once each time, a warehouse hears of it and asks for a courier, a bookkeeper hears of it from the
# warehouse, and a fourth machine counts. The second card is really declined, and that is known PERSON_S seconds later.
#
#   error   Nobody goes back. The shop is told that the card was declined, and has code for that. The bank and the courier were
#           asked at once, as they are without us.
#   all     All four go back to one common moment. We have no command for that, so we let the fourth machine hear of each order
#           too: it asks the warehouse twice a second. Then it is saved with the others, and goes back with them. This is kind
#           to that way: the moment is the last one that it could be, half a second at most after the guess. Who saves a group
#           every minute goes back further.
#   ours    Those go back that could have heard.
#
# What we count: who still believes that order 2 was paid, what left for it, and how much good work of the fourth machine is
# thrown away. The first way also shows what the saves cost: its three orders go through the same machines without one.
#
# The gateway runs with the routes and the names that killtests/routes.sh gives this test.
TEST=14-three-ways
source "$(dirname "$0")/lib.sh"
source "$(dirname "$0")/group.sh"
PERSON_S=${PERSON_S:-10}

say "the same programs without us: everybody waits for the true answers"
waiting_for_the_truth

count() { state counter | jq .count; }
begin() { # WAY MS: four new machines with their programs, a bank that takes MS to answer, and three orders told "paid"
    say "$1: four machines, and three orders"
    way=$1 bank=$RESULTS/$1.jsonl
    companies_at 9200 "$bank" "$2"
    meet "$way"
    start_all
    run books
    run warehouse
    run counter
    local began; began=$(now_ms)
    run shop "$ORDERS"
    until_state shop '.orders | length == 3' >/dev/null || stop "the shop did not get through its orders"
    orders_ms=$(($(now_ms) - began))
    check "$way: three machines believe that every order is paid" "1 1 1" "$(believers)"
    for name in "${names[@]}"; do born[$name]=$(state "$name" | jq -r .born); done
    # The time that a person takes, and in which the fourth machine works on.
    local from=$(($(count))) at; at=$(now_ms)
    sleep "$PERSON_S"
    before=$(count)
    a_count_ms=$(((($(now_ms) - at)) / (before - from)))
    saves=$(watched | grep -cE "(${first[shop]}|${first[warehouse]}|${first[books]}|${first[counter]}) was saved" || true)
}
believers() { # of the shop, the warehouse and the bookkeeper: 1 for who has order 2 as paid
    echo "$(state shop | jq '[.orders[] | select(.order == 2 and .status == "paid")] | length')" \
        "$(state warehouse | jq '[.heard[] | select(.order == 2 and .status == "paid")] | length')" \
        "$(state books | jq '[.entries[] | select(.order == 2 and .status == "paid")] | length')"
}
end() { # WENT_BACK BACK_MS: writes what came of it, and makes room for the next way
    local wrong parcels
    wrong=$(believers | tr ' ' '\n' | grep -c 1 || true)
    parcels=$(jq -s '[.[] | select(.order == 2)] | length' "$bank.parcels")
    jq -n --arg way "$way" --argjson orders "$orders_ms" --argjson saves "$saves" --argjson back "$1" --argjson ms "$2" --argjson wrong "$wrong" --argjson parcels "$parcels" \
        --argjson lost "$lost" --argjson each "$a_count_ms" \
        '{($way): {three_orders_ms:$orders,saves_for_them:$saves,went_back:$back,from_the_no_until_they_answer_again_ms:$ms,still_believe_it_was_paid:$wrong,parcels_for_the_refused_order:$parcels,work_thrown_away_ms:($lost * $each)}}' | tee "$RESULTS/$way.way"
    for name in "${names[@]}"; do vx machine stop "${now[$name]}" --force --wait >/dev/null; done
    kill "${running[-1]}"
    wait "${running[-1]}" 2>/dev/null || true
}
thrown_away() { # how far the fourth machine's count is behind the one before the no
    local after; after=$(count)
    lost=$((before > after ? before - after : 0))
    echo "the fourth machine had counted to $before, and is at $after now"
}
yes_and_no() { # NAME…: a person says yes to all, and the bank no to order 2. Then NAME… go back, and a person says yes to the rest
    yes_to_all "$RESULTS/first" || stop "there is no line to type: $(cat "$RESULTS/first")"
    before=$(count)
    eval "$(cat "$RESULTS/first.line")" >"$RESULTS/commit.said" 2>&1 || true
    grep -q 'was guessed wrong' "$RESULTS/commit.said" || stop "the commit did not find the wrong guess: $(cat "$RESULTS/commit.said")"
    # The gateway has the bank's no from here on.
    local no; no=$(now_ms)
    went_back "$@"
    back_ms=$(($(now_ms) - no))
    thrown_away
    until_state shop '(.orders | length == 3) and .orders[1].status == "declined"' >/dev/null || stop "the shop was not told the truth"
    yes_to_all "$RESULTS/second" || stop "there is no line to type: $(cat "$RESULTS/second")"
    eval "$(cat "$RESULTS/second.line")" >"$RESULTS/commit.said" 2>&1 || stop "not all of the rest was sent: $(cat "$RESULTS/commit.said")"
    settled "$way"
    for name in "${names[@]}"; do check "$way: in $name it is the same process" "${born[$name]}" "$(state "$name" | jq -r .born)"; done
    for name in shop warehouse books; do check "$way: $name remembers what it would have by waiting" "$(cat "$RESULTS/$name.plain.states")" "$(state "$name" | remembered)"; done
    same_ids "$way"
    check "$way: the bank and the courier have written down the same as without us" "$(cat "$RESULTS/companies.plain.states")" "$(companies "$bank")"
}

BANK=https://late.payments.example/late COURIER=https://now.shipping.example
begin error 0
before=$(count)
[ "$(jq -s '[.[].order] == [2]' "$bank.declined")" = true ] || stop "the bank did not decline order 2"
inside "${now[shop]}" "curl -s -m 5 -d '{\"order\":2}' http://127.0.0.1:8080/refused" >/dev/null
thrown_away
check "error: the shop knows better, and the warehouse and the bookkeeper do not" "0 1 1" "$(believers)"
check "error: one too many is gone from the shelf" 7 "$(state warehouse | jq .shelf)"
check "error: a parcel has left for the refused order" "[1,2,3]" "$(jq -cs '[.[].order]' "$bank.parcels")"
check "error: no machine was saved, and none went back" "0 0 0 0 0" "$saves $(undone "${first[shop]}") $(undone "${first[warehouse]}") $(undone "${first[books]}") $(undone "${first[counter]}")"
end 0 null

BANK=https://api.payments.example COURIER=https://api.shipping.example
WATCHES=yes begin all 300
yes_and_no "${names[@]}"
holds "all: the fourth machine lost at least what it did while the person thought" test "$((lost * a_count_ms))" -ge "$((PERSON_S * 1000))"
check "all: each of the four went back once" "1 1 1 1" "$(undone "${first[shop]}") $(undone "${first[warehouse]}") $(undone "${first[books]}") $(undone "${first[counter]}")"
end 4 "$back_ms"

begin ours 300
yes_and_no shop warehouse books
check "ours: the fourth machine lost nothing" 0 "$lost"
check "ours: it is the same machine, and was never saved" "${first[counter]} 0" "$(where "${host[counter]}") $(watched | grep -c "${first[counter]} was saved" || true)"
check "ours: each of the other three went back once" "1 1 1" "$(undone "${first[shop]}") $(undone "${first[warehouse]}") $(undone "${first[books]}")"
end 3 "$back_ms"

watched | sed -n 's/.*while a program waited, in \([0-9]*\) ms$/\1/p' >"$RESULTS/saves"
finish "$(jq -s --argjson person "$PERSON_S" --argjson save "$(median <"$RESULTS/saves")" '{person_s: $person, save_ms_median: $save} + add' "$RESULTS"/{error,all,ours}.way)"
