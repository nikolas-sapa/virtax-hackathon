#!/usr/bin/env bash
# The demo, and kill-test 4. A shop is jammed, with 37 orders that exist only in its memory. We copy the running
# machine three times and try another fix in each copy. We keep the one that is right, and kill the gateway while
# its payments go out. The payment company's own log is the judge: empty until we choose, then each customer once.
#
# AGENT=yes: the fixes are not ours. A real AI agent writes one in each copy, and the same check decides.
# That needs `npm ci` with the development packages, and credentials for the Claude API.
AGENT=${AGENT:-}
TEST=04-three-copies${AGENT:+-agent}
source "$(dirname "$0")/lib.sh"
GATEWAY=10.64.255.200
paid=$RESULTS/paid.jsonl orders=$RESULTS/orders.json
: >"$paid"
: >"$paid.again"
# It answers 200 ms after it was paid, so that a kill right after a payment finds that payment in doubt.
node demo/payments.ts 9200 "$paid" 200 &
company=$!
trap 'kill $company 2>/dev/null || true' EXIT
stop() { echo "$*" >&2; exit 1; }

undo() { sudo --preserve-env=VIRTAX_API,VIRTAX_API_KEY "$(command -v node)" src/cli.ts "$@"; }
gateway_pid() { pgrep -u virtax-undo | sort | tr '\n' ' '; }
payments() { wc -l <"$paid" | tr -d ' '; }
# An agent can leave a shop that takes a call and never answers it.
shop() { inside "$1" 'timeout 5 wget -q -O - http://127.0.0.1:8080/'; }
# until_shop MACHINE JQ-CONDITION: waits until the shop's status fits, and prints it.
until_shop() {
    local now
    for _ in $(seq 200); do
        now=$(shop "$1" 2>/dev/null || true)
        if [ -n "$now" ] && jq -e "$2" >/dev/null <<<"$now"; then echo "$now"; return; fi
        sleep 0.1
    done
    echo "the shop in $1 never got to: $2. It says: $now" >&2
    return 1
}

say "a shop, and 37 customers"
node demo/customers.ts >"$orders"
machine=$(undo start shop "$(infra/image.sh library/node:24-alpine)" -- sleep infinity)
inside "$machine" 'mkdir -p /shop/fixes'
files=(shop.ts live.ts start.sh)
# The agent must not find our fixes in its machine.
[ -n "$AGENT" ] || files+=(fixes/restart.sh fixes/charge-again.sh fixes/read-comma.sh)
for file in "${files[@]}"; do
    vx machine fs write "$machine" "/shop/$file" <"demo/$file" >/dev/null
done
inside "$machine" 'sh /shop/start.sh'
until_shop "$machine" '.orders == 0' >/dev/null
# On the command line, never in a file: the orders must exist in the shop's memory only.
inside "$machine" "node --input-type=module -e 'for (const order of JSON.parse(atob(\"$(base64 -w0 "$orders")\"))) await fetch(\"http://127.0.0.1:8080/\", { method: \"POST\", body: JSON.stringify(order) })'"
before=$(until_shop "$machine" '.jammed | contains("cannot read")')
echo "$before"
pid=$(jq .pid <<<"$before")
check "the shop has every order" 37 "$(jq .orders <<<"$before")"
holds "it is jammed, and customers wait" test "$(jq .waiting <<<"$before")" -gt 0
customer=$(jq -r '.[0].customer' "$orders")
search() { inside "$machine" "grep -rl $customer /shop /root /tmp /var /etc /home 2>/dev/null | tr '\\n' ' '"; }
inside "$machine" "echo $customer >/tmp/planted"
check "a search for a customer finds a file planted for it" "/tmp/planted " "$(search)"
inside "$machine" 'rm /tmp/planted'
check "and without that, no file of the machine has the customer" "" "$(search)"

say "${#fixes[@]} copies of the running machine, all at once"
checkpoint=$(undo checkpoint "$machine" jammed 2>/dev/null)
began=$(now_ms)
for fix in "${fixes[@]}"; do undo fork "$checkpoint" >"$RESULTS/$fix.machine" & forks+=($!); done
for fork in "${forks[@]}"; do wait "$fork"; done
copies_ms=$(($(now_ms) - began))
declare -A copy
for fix in "${fixes[@]}"; do
    copy[$fix]=$(cat "$RESULTS/$fix.machine")
    now=$(until_shop "${copy[$fix]}" '.orders >= 0')
    check "the copy for $fix is the same process with the same orders" "$pid 37 $(jq .waiting <<<"$before")" "$(jq -r '"\(.pid) \(.orders) \(.waiting)"' <<<"$now")"
done

say "a fix in each"
try_fix() { # FIX
    if [ -n "$AGENT" ]; then agent_in "${copy[$1]}" "$1"; else inside "${copy[$1]}" "SHOP_PID=$pid sh /shop/fixes/$1.sh"; fi
}
began=$(now_ms)
for fix in "${fixes[@]}"; do try_fix "$fix" & tries+=($!); done
for try in "${tries[@]}"; do wait "$try"; done
fixes_ms=$(($(now_ms) - began))
right='' rights=0 candidates=()
declare -A sealed
for fix in "${fixes[@]}"; do
    # Our own fixes all end the queue. An agent's may not, and is judged as it is.
    now=$(until_shop "${copy[$fix]}" '.waiting == 0') || { [ -n "$AGENT" ] && now=$(shop "${copy[$fix]}" || echo '{"orders":0}'); }
    sealed[$fix]=$(undo checkpoint "${copy[$fix]}" "$fix" 2>"$RESULTS/$fix.save") || {
        cat "$RESULTS/$fix.save" >&2
        [ -n "$AGENT" ] || stop "the copy for $fix cannot be saved"
        unset "sealed[$fix]"
        continue
    }
    undo review "${sealed[$fix]}" --json | jq -r '.releases[].body' >"$RESULTS/$fix.charges"
    verdict=$(node demo/verdict.ts "$orders" "$RESULTS/$fix.charges") || verdict="its charges cannot be read"
    if [ "$verdict" = right ] && ! whole "${copy[$fix]}" "$pid" 37; then verdict=$DEAD; fi
    printf '%-17s it holds %2d orders and would charge %2d times: %s\n' "$fix" "$(jq .orders <<<"$now")" "$(wc -l <"$RESULTS/$fix.charges")" "$verdict"
    if [ "$verdict" = right ]; then candidates+=("$fix"); fi
done
# A shop can also have died while the others were judged.
for fix in "${candidates[@]}"; do
    if whole "${copy[$fix]}" "$pid" 37; then right=${right:-$fix} rights=$((rights + 1)); else echo "$fix: $DEAD"; fi
done
if [ -n "$AGENT" ]; then
    holds "a fix of the agent is right, by the customers' own orders" test "$rights" -gt 0
else
    check "one copy is right, by the customers' own orders" "1 read-comma" "$rights $right"
fi
check "the payment company has heard nothing at all" 0 "$(payments)"

say "keep that one, and kill the gateway while its payments go out"
[ -n "$right" ] || stop "without a right copy there is nothing to keep"
undo review "${sealed[$right]}" --json >"$RESULTS/release.json"
manifest=$(jq -r .manifest "$RESULTS/release.json")
gateway=$(gateway_pid)
undo commit "${sealed[$right]}" "$manifest" >"$RESULTS/commit.said" 2>&1 &
commit=$!
until [ "$(payments)" -ge 10 ]; do
    kill -0 "$company" 2>/dev/null || stop "the payment company is not running: is port 9200 taken?"
    kill -0 "$commit" 2>/dev/null || stop "the commit ended early: $(cat "$RESULTS/commit.said")"
    sleep 0.02
done
sudo pkill -KILL -u virtax-undo
at_kill=$(payments)
holds "it was killed half-way, after $at_kill payments" test "$at_kill" -lt 37
status=0; wait "$commit" || status=$?
holds "and the commit command noticed" test "$status" != 0
# Of this run's own effects: the ledger keeps those of every run.
all_sent() { undo ls 2>/dev/null | awk '$2 == "sent" {print $1}' | grep -cxFf <(tr ',' '\n' <<<"$manifest") || true; }
for _ in $(seq 60); do sent=$(all_sent); [ "$sent" = 37 ] && break; sleep 0.5; done
check "every effect of the copy we kept is sent" 37 "$sent"
holds "another gateway finished the work" test -n "$(gateway_pid)" -a "$(gateway_pid)" != "$gateway"
sleep 1
check "the payment company made 37 payments" 37 "$(payments)"
again=$(wc -l <"$paid.again" | tr -d ' ')
check "one was in doubt at the kill, and was asked for again with its own key" 1 "$again"
check "each customer paid once, and the right amount" right "$(node demo/verdict.ts "$orders" "$paid")"

say "the others are gone"
points() { vx point list --json | jq '.points | length'; }
before=$(points)
undo clean >"$RESULTS/clean.said"
ours=$(jq -nc '$ARGS.positional' --args "$machine" "${copy[@]}")
check "of the shop and its copies, one is left" "${copy[$right]}" "$(vx machine list --json | jq -r --argjson ours "$ours" '.machines[].id | select(IN($ours[]))')"
losers=$(for fix in "${!sealed[@]}"; do [ "$fix" = "$right" ] || echo "${sealed[$fix]}"; done | sort)
check "the saves of the copies that lost are removed, and not the ones we can still go back to" "$losers" \
    "$(printf '%s\n' "$checkpoint" "${sealed[@]}" | grep -xFf "$RESULTS/clean.said" | sort)"
check "virtax has as many fewer" "$(grep -c '^cp_' "$RESULTS/clean.said" || true)" "$((before - $(points)))"
check "the shop still runs, the same process with every order" "$pid 37 0" "$(shop "${copy[$right]}" | jq -r '"\(.pid) \(.orders) \(.waiting)"')"

finish "$(jq -n --argjson c "$copies_ms" --argjson k "$at_kill" --argjson a "$again" --argjson r "$rights" --argjson f "$fixes_ms" --argjson used "$([ -z "$AGENT" ] && echo null || agents_used)" '{three_copies_running_ms:$c,payments_before_the_kill:$k,asked_again_after_it:$a,payments:37}
    + if $used == null then {} else {fixes_by_agents:($used|length),of_them_right:$r,agents:$used,until_the_last_agent_was_done_ms:$f} end')"
