#!/usr/bin/env bash
# The demo, and kill-test 4. A shop is jammed, with 37 orders that exist only in its memory. We copy the running
# machine three times and try another fix in each copy. We keep the one that is right, and kill the gateway while
# its payments go out. The payment company's own log is the judge: empty until we choose, then each customer once.
TEST=04-three-copies
source "$(dirname "$0")/lib.sh"
GATEWAY=10.64.255.200
paid=$RESULTS/paid.jsonl orders=$RESULTS/orders.json
: >"$paid"
node demo/payments.ts 9200 "$paid" 100 &
trap 'kill %1' EXIT

undo() { sudo env "VIRTAX_API=$VIRTAX_API" "VIRTAX_API_KEY=$VIRTAX_API_KEY" "$(command -v node)" src/cli.ts "$@"; }
gateway_pid() { pgrep -u virtax-undo | sort | tr '\n' ' '; }
payments() { wc -l <"$paid" | tr -d ' '; }
shop() { inside "$1" 'wget -q -O - http://127.0.0.1:8080/'; }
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
machine=$(undo start shop docker.io/library/node:24-alpine -- sleep infinity)
inside "$machine" 'mkdir -p /shop/fixes'
for file in shop.ts live.ts start.sh fixes/restart.sh fixes/charge-again.sh fixes/read-comma.sh; do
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
check "no order is in any file of the machine" 0 "$(inside "$machine" "grep -rl $(jq -r '.[0].customer' "$orders") /shop /root /tmp /var /etc /home 2>/dev/null | wc -l" | tr -d ' ')"

say "three copies of the running machine, all at once"
checkpoint=$(undo checkpoint "$machine" jammed 2>/dev/null)
fixes=(restart charge-again read-comma)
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
for fix in "${fixes[@]}"; do inside "${copy[$fix]}" "SHOP_PID=$pid sh /shop/fixes/$fix.sh" & tries+=($!); done
for try in "${tries[@]}"; do wait "$try"; done
right=
declare -A sealed
for fix in "${fixes[@]}"; do
    now=$(until_shop "${copy[$fix]}" '.waiting == 0')
    sealed[$fix]=$(undo checkpoint "${copy[$fix]}" "$fix" 2>/dev/null)
    undo review "${sealed[$fix]}" --json | jq -r '.releases[].body' >"$RESULTS/$fix.charges"
    verdict=$(node demo/verdict.ts "$orders" "$RESULTS/$fix.charges")
    printf '%-13s it holds %2d orders and would charge %2d times: %s\n' "$fix" "$(jq .orders <<<"$now")" "$(wc -l <"$RESULTS/$fix.charges")" "$verdict"
    if [ "$verdict" = right ]; then right="$right$fix"; fi
done
check "one copy is right, by the customers' own orders" read-comma "$right"
check "the payment company has heard nothing at all" 0 "$(payments)"

say "keep that one, and kill the gateway while its payments go out"
manifest=$(undo review "${sealed[$right]}" --json | jq -r .manifest)
gateway=$(gateway_pid)
undo commit "${sealed[$right]}" "$manifest" >/dev/null 2>&1 &
commit=$!
until [ "$(payments)" -ge 10 ]; do sleep 0.02; done
sudo pkill -KILL -u virtax-undo
at_kill=$(payments)
holds "it was killed half-way, after $at_kill payments" test "$at_kill" -lt 37
status=0; wait "$commit" || status=$?
holds "and the commit command noticed" test "$status" != 0
for _ in $(seq 300); do [ "$(undo ls 2>/dev/null | grep -c '  sent  ' || true)" = 37 ] && break; sleep 0.1; done
holds "another gateway finished the work" test -n "$(gateway_pid)" -a "$(gateway_pid)" != "$gateway"
sleep 1
check "the payment company was asked for 37 payments" 37 "$(payments)"
check "each customer paid once, and the right amount" right "$(node demo/verdict.ts "$orders" "$paid")"

say "the others are gone"
undo clean >/dev/null
check "one machine is left" "${copy[$right]}" "$(vx machine list --json | jq -r '.machines[].id' | tr '\n' ' ' | sed 's/ $//')"
check "the shop still runs, the same process with every order" "$pid 37 0" "$(shop "${copy[$right]}" | jq -r '"\(.pid) \(.orders) \(.waiting)"')"

finish "$(jq -n --argjson c "$copies_ms" --argjson k "$at_kill" '{three_copies_running_ms:$c,payments_before_the_kill:$k,payments:37}')"
