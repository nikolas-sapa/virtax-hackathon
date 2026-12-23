#!/usr/bin/env bash
# Kill-test 8. A fleet from one instant: pin the working shop's point, start copies from the pin while the
# demo waits, and time all of it. At 1, 3 and 10 copies: from the command to all running, median of three
# runs, against a cold boot. Each copy asks its own fix through the gateway, and the world holds every one
# until a person commits: a fleet changes nothing about what a person must approve.
TEST=08-fleet
source "$(dirname "$0")/lib.sh"
GATEWAY=10.64.255.200
paid=$RESULTS/paid.jsonl orders=$RESULTS/orders.json
: >"$paid"
# It answers 200 ms after it was paid, so that a kill right after a payment finds that payment in doubt.
node demo/payments.ts 9200 "$paid" 200 &
company=$!
undo() { sudo env "VIRTAX_API=$VIRTAX_API" "VIRTAX_API_KEY=$VIRTAX_API_KEY" "$(command -v node)" src/cli.ts "$@"; }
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
files=(shop.ts live.ts start.sh)
for file in "${files[@]}"; do
    vx machine fs write "$machine" "/shop/$file" <"demo/$file" >/dev/null
done
vx machine fs write "$machine" "/shop/fixes/charge-again.sh" <"demo/fixes/charge-again.sh"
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
search() { inside "$machine" "grep -rl $customer /shop /root /tmp /var /etc /home 2>/dev/null | tr '\n' ' '"; }
inside "$machine" "echo $customer >/tmp/planted"
check "a search for a customer finds a file planted for it" "/tmp/planted " "$(search)"
inside "$machine" 'rm /tmp/planted'
check "and without that, no file of the machine has the customer" "" "$(search)"

say "the pin, and the cold boot it is measured against"
checkpoint=$(undo checkpoint "$machine" jammed 2>/dev/null)
point=$(undo pin "$checkpoint")
check "the point is pinned" yes "$(vx point get "$point" --json | jq -r 'if (.pinned.workers // 0) > 0 then "yes" else "no" end')"
# A cold boot, from the image: what a start costs when it reads the pool and no pin.
began=$(now_ms)
cold=$(undo start cold docker.io/library/node:24-alpine)
cold_ms=$(($(now_ms) - began))
vx machine stop "$cold" --force --wait >/dev/null
vx machine remove "$cold" --disks all >/dev/null

say "a fleet from the pin, timed at 1, 3 and 10 copies"
for count in 1 3 10; do
    began=$(now_ms)
    readarray -t made <<<"$(undo fleet "$checkpoint" "$count")"
    fleet_ms[$count]=$(($(now_ms) - began))
    up=0
    for id in "${made[@]}"; do [ "$(shop "$id" | jq .orders)" = 37 ] && up=$((up + 1)); done
    check "$count copies came up, all the same shop with every order" "$count" "$up"
    for id in "${made[@]}"; do
        vx machine stop "$id" --force --wait >/dev/null
        vx machine remove "$id" --disks all >/dev/null
    done
done

say "ten copies, each asking its own fix, all held until the person says so"
readarray -t ten <<<"$(undo fleet "$checkpoint" 10)"
fixes=()
for id in "${ten[@]}"; do
    inside "$id" "SHOP_PID=$pid sh /shop/fixes/charge-again.sh" & fixes+=($!)
done
for fix in "${fixes[@]}"; do wait "$fix"; done
check "the payment company has heard nothing at all" 0 "$(payments)"
# The person reviews one copy, and says yes to it: its charges alone go out, each customer once.
sealed=$(undo checkpoint "${ten[0]}" chose 2>/dev/null)
manifest=$(undo review "$sealed" --json | jq -r .manifest)
undo commit "$sealed" "$manifest" >/dev/null
for _ in $(seq 600); do [ "$(payments)" -ge 37 ] && break; sleep 0.1; done
check "the payment company made 37 payments" 37 "$(payments)"
check "each customer paid once, and the right amount" right "$(node demo/verdict.ts "$orders" "$paid")"

say "the others are gone"
undo clean >/dev/null
left=$(vx machine list --json | jq -r --argjson ours "$(jq -nc '$ARGS.positional' --args "$machine" "${ten[@]}")" '.machines[].id | select(IN($ours[]))')
check "of the shop and its ten copies, the copy the person chose is left" "${ten[0]}" "$left"
check "the shop still runs, the same process with every order" "$pid 37 0" "$(shop "$machine" | jq -r '"\(.pid) \(.orders) \(.waiting)"')"

finish "$(jq -n --argjson cold "$cold_ms" \
    --argjson one "${fleet_ms[1]}" --argjson three "${fleet_ms[3]}" --argjson ten "${fleet_ms[10]}" \
    '{cold_boot_ms:$cold,from_the_pin:{one_copy_ms:$one,three_copies_ms:$three,ten_copies_ms:$ten},payments:37}')"
