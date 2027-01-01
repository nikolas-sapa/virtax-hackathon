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
# the truth. The fourth never stops. The journal (src/journal.ts), a second host service beside the gateway, is read at the
# end: from it alone, without the ledger, the same machines must be the ones that could have heard (docs/19).
#
# The judge: the shop, the warehouse and the bookkeeper run on this server too, plainly, where everybody waits for the true answers.
# In the end the three remember the same in both, and the bank and the courier have written down the same. Only the ids of the
# charges differ: a program keeps the one that we made up for a guess, and the true one stands in all that leaves.
#
# At the end somebody removes the fourth machine by hand, and says so. Nobody waits for it, and another one takes its name.
#
# CALM=yes: nobody is killed. That is for the times that it takes.
#
# The gateway runs with the routes and the names that killtests/routes.sh gives this test.
CALM=${CALM:-}
TEST=13-a-group${CALM:+-calm}
source "$(dirname "$0")/lib.sh"
source "$(dirname "$0")/group.sh"
bank=$RESULTS/bank.jsonl
companies_at 9200 "$bank" 300
meet

say "the same programs without us: everybody waits for the true answers"
waiting_for_the_truth
check "without us, order 2 is declined and the others get a parcel" '[1,3] [2] [1,3]' "$(jq -cs '[.[].order]' "$plain") $(jq -cs '[.[].order]' "$plain.declined") $(jq -cs '[.[].order]' "$plain.parcels")"

say "four machines, and in each a program that calls the others by their names"
start_all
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
check "the counter was not saved for a guess" 0 "$(watched | grep -c "^.*${first[counter]} was saved" || true)"
hold

say "one yes for all of them$([ -n "$CALM" ] || echo ", and the gateway is killed while the payments go out")"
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
went_back shop warehouse books
all_back_ms=$(($(now_ms) - declined))
until_state shop '(.orders | length == 3) and .orders[1].status == "declined"' >/dev/null || stop "the shop was not told the truth"
check "the counter is the same machine" "${first[counter]}" "$(where "${host[counter]}")"
for name in "${names[@]}"; do check "in $name it is the same process" "${born[$name]}" "$(state "$name" | jq -r .born)"; done
check "each of the three went back once, and the counter never" "1 1 1, then 0 0 0, and 0" \
    "$(undone "${first[shop]}") $(undone "${first[warehouse]}") $(undone "${first[books]}"), then $(undone "${now[shop]}") $(undone "${now[warehouse]}") $(undone "${now[books]}"), and $(undone "${first[counter]}")"
check "no parcel has left for order 2, or for what came after it" '[1]' "$(jq -cs '[.[].order]' "$bank.parcels")"

say "the journal, the second book, says the same"
# The journal (src/journal.ts) is a host service of its own, beside the gateway: what its machines told it is on the
# worker's disk, outside every machine, and no rewind of a machine takes it back. From it alone, without the ledger,
# the same question that the rewind answers: who could have heard of the shop since it began its orders? The counter
# talked to the warehouse before that, and is not among them; the three that went back are.
# The journal's file is on the worker, where the worker gives the service room: its address is read over HTTP, which
# this server reaches, as up.sh proved. What was said on the way is in the journal's log.
curl -s -m 10 "http://${JOURNAL_ADDRESS:-10.64.255.202}/contacts" >"$RESULTS/contacts.jsonl" 2>/dev/null || true
# What the second book has, and what was said on the way to it: the journal's own log, and a relay's. A line that is
# missing is silence, so before the checks are read, the silence is made loud.
sudo cat /var/lib/virtax/services/host/undo-journal/log 2>/dev/null | tail -n 10 || true
inside "${now[shop]}" 'tail -n 5 /tmp/undo-relay.log' 2>/dev/null || true
journal() { node "$(dirname "$0")/contact-journal.ts" "$1" "$RESULTS/contacts.jsonl" "${@:2}"; }
heard_of=$(journal heard "${host[shop]}" "$began" "${first[shop]},${first[warehouse]},${first[books]},${first[counter]}")
check "from the journal alone: who could have heard of the shop since the orders began" \
    "$(printf '%s\n' "${host[shop]}" "${host[warehouse]}" "${host[books]}" | sort | tr '\n' ' ' | sed 's/ $//')" "$heard_of"
check "the journal says nothing of the counter, whose talk with the warehouse was before that" "0" \
    "$(printf '%s\n' "$heard_of" | grep -c "${host[counter]}" || true)"
check "the platform knew the machine that journalled as the shop: it is the one that went back" "${first[shop]}" \
    "$(journal machines-of "${host[shop]}" | grep -o "${first[shop]}" | head -n 1)"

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
same_ids
companies "$bank" >"$RESULTS/companies.group.states"
check "the bank and the courier have written down the same" "$(cat "$RESULTS/companies.plain.states")" "$(cat "$RESULTS/companies.group.states")"
check "no id that we made up ever left" 0 "$(cat "$bank" "$bank.declined" "$bank.parcels" "$bank.again" | grep -c undoid || true)"
holds "of the requests in doubt at the kills, at most one each was asked for again" test "$(lines_of "$bank.again")" -le "$([ -z "$CALM" ] && echo 2 || echo 0)"
counter=$(state counter)
holds "the counter never went down: $count_before, then $(jq .count <<<"$counter")" test "$(jq .count <<<"$counter")" -gt "$count_before"
settled
machines=$(vx machine list --json | jq -r '.machines[].id')
check "the three old machines are gone, and the four of now are there" "0 4" \
    "$(grep -cxF -e "${first[shop]}" -e "${first[warehouse]}" -e "${first[books]}" <<<"$machines" || true) $(grep -cxF -e "${now[shop]}" -e "${now[warehouse]}" -e "${now[books]}" -e "${now[counter]}" <<<"$machines" || true)"

say "somebody removes the counter, and says that it is gone"
counted() { undo review --group --json | jq --arg name "${host[counter]}" '[.machines[] | select(.name == $name)] | length'; }
status=0; undo forget "${first[counter]}" 2>"$RESULTS/forget.said" || status=$?
check "while it is there, it is not forgotten" "1 1" "$status $(counted)"
vx machine stop "${first[counter]}" --force --wait >/dev/null
vx machine remove "${first[counter]}" --disks all >/dev/null
check "removed, it still counts, for nobody has said so" 1 "$(counted)"
undo forget "${first[counter]}" || stop "it was not forgotten"
check "now it does not" 0 "$(counted)"
check "whoever calls it hears that it is gone" 502 "$(inside "${now[shop]}" "curl -s -m 20 -o /dev/null -w '%{http_code}' https://${host[counter]}/state")"
start counter
now[counter]=$(cat "$RESULTS/counter.machine")
run counter
check "another one has its name, and asks the warehouse as the first one did" "true" "$(until_state counter '.left != null' | jq '.left != null')"
settled "after that"
watched | sed -n 's/.*was guessed wrong: .* in \([0-9]*\) ms$/\1/p' >"$RESULTS/rewinds"
watched | sed -n 's/.*while a program waited, in \([0-9]*\) ms$/\1/p' >"$RESULTS/saves"

finish "$(jq -n --argjson spread "$spread_ms" --argjson back "$all_back_ms" --argjson rewind "$([ -s "$RESULTS/rewinds" ] && median <"$RESULTS/rewinds" || echo null)" --argjson saves "$(lines_of "$RESULTS/saves")" --argjson save "$(median <"$RESULTS/saves")" --argjson pause "$(jq .longest_pause_ms <<<"$counter")" \
    '{machines:4,went_back:3,three_orders_on_guesses_ms:$spread,saves_for_a_guess:$saves,save_ms_median:$save,rewind_ms_median:$rewind,from_the_no_until_all_three_answer_again_ms:$back,longest_pause_of_the_fourth_ms:$pause}')"
