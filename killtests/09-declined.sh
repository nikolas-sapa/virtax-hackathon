#!/usr/bin/env bash
# The demo with guess and rewind, and kill-test 9. The shop knows nothing of us: it charges a card at a website, is
# told "paid" at once, and sends the parcel. It is jammed, we repair it in three copies, and keep the right one. While
# its payments go out we kill the gateway, and ONE CARD IS REALLY DECLINED. By then the shop has long sent that parcel
# and served everyone behind, all on a guess. The machine goes back to the moment it asked, by itself, and the same
# process hears "declined". The companies' own logs are the judge: every good card is charged once, each paid order
# gets one parcel that names its true charge, and the declined one gets none.
#
# AGENT=yes: the fixes are not ours. A real AI agent writes one in each copy, and the same check decides. That needs
# `npm ci` with the development packages, and credentials for the Claude API.
#
# The gateway runs with the routes that killtests/routes.sh names for this test.
AGENT=${AGENT:-}
TEST=09-declined${AGENT:+-agent}
source "$(dirname "$0")/lib.sh"
ORDERS=16 # a save for each guess
paid=$RESULTS/paid.jsonl orders=$RESULTS/orders.json
for log in "$paid" "$paid.again" "$paid.declined" "$paid.parcels"; do : >"$log"; done
node demo/payments.ts 9200 "$paid" 100 &
company=$!
trap 'kill $company 2>/dev/null || true' EXIT
stop() { echo "$*" >&2; exit 1; }

undo() { sudo --preserve-env=VIRTAX_API,VIRTAX_API_KEY "$(command -v node)" src/cli.ts "$@"; }
save() { # MACHINE LABEL: again when the watcher was saving it too, but not for ever: an agent may have broken its copy
    for _ in $(seq 20); do
        undo checkpoint "$1" "$2" 2>"$RESULTS/$2.save" && return
        cat "$RESULTS/$2.save" >&2
        sleep 0.2
    done
    return 1
}
open_now() { undo ls 2>/dev/null | awk '$2 == "open" {print $3}' | sort; }
lines_of() { wc -l <"$1" | tr -d ' '; }
heard() { cat "$paid" "$paid.declined" "$paid.parcels" | wc -l | tr -d ' '; }
# An agent can leave a shop that takes a call and never answers it.
shop() { inside "$1" 'timeout 5 wget -q -O - http://127.0.0.1:8080/'; }
until_shop() { # MACHINE JQ-CONDITION: waits until the shop's status fits, and prints it
    local now
    for _ in $(seq 400); do
        now=$(shop "$1" 2>/dev/null || true)
        if [ -n "$now" ] && jq -e "$2" >/dev/null <<<"$now"; then echo "$now"; return; fi
        sleep 0.1
    done
    echo "the shop in $1 never got to: $2. It says: $now" >&2
    # It must not ask for anything that is held: that would be judged as a charge of the shop.
    inside "$1" 'cat /etc/hosts; ps ax -o pid,stat,wchan:20,args; tail -n 20 /tmp/undo-relay.log; date
        cat /proc/net/tcp; curl -sv -m 5 https://api.payments.example/ 2>&1 | tail -n 20' >&2 || true
    return 1
}
sent_of() { undo ls 2>/dev/null | awk '$2 == "sent" {print $1}' | grep -cxFf <(grep -o 'eff_[0-9]*' <<<"$1") || true; }

say "a shop that knows nothing of us, and $ORDERS customers"
# The canary is asked before the run's work, so before the shop: the screen shows the copies of the newest
# machine that was started, and the canary's machine is not the demo's.
canary before 2>>"$RESULTS/$TEST.canary" || true
node demo/customers.ts "$ORDERS" >"$orders"
bad=$(jq '.[] | select(.card == "4000000000000002") | .id' "$orders")
# The full image has python, which our relay needs in the machine.
machine=$(undo start shop "$(infra/image.sh library/node:24)" -- sleep infinity)
check "the machine has the relay in it" yes "$(inside "$machine" 'test -f /etc/undo/relay.py && echo yes || echo no')"
inside "$machine" 'mkdir -p /shop/fixes'
files=(shop.ts live.ts start.sh)
# The agent must not find our fixes in its machine.
[ -n "$AGENT" ] || files+=(fixes/restart.sh fixes/charge-again.sh fixes/read-comma.sh)
for file in "${files[@]}"; do
    vx machine fs write "$machine" "/shop/$file" <"demo/$file" >/dev/null
done
sites="PAYMENTS=https://api.payments.example SHIPPING=https://api.shipping.example"
inside "$machine" "$sites sh /shop/start.sh"
until_shop "$machine" '.orders == 0' >/dev/null
began=$(now_ms)
inside "$machine" "node --input-type=module -e 'for (const order of JSON.parse(atob(\"$(base64 -w0 "$orders")\"))) await fetch(\"http://127.0.0.1:8080/\", { method: \"POST\", body: JSON.stringify(order) })'"
before=$(until_shop "$machine" '.jammed | contains("cannot read")')
echo "$before"
pid=$(jq .pid <<<"$before") waiting=$(jq .waiting <<<"$before")
served=$((ORDERS - waiting))
each_ms=$((($(now_ms) - began) / served))
holds "it served $served customers on guesses, and is jammed" test "$waiting" -gt 0
check "nobody outside has heard anything" 0 "$(heard)"
hold

say "three copies of the running machine, and a fix in each"
checkpoint=$(save "$machine" jammed)
for fix in "${fixes[@]}"; do undo fork "$checkpoint" >"$RESULTS/$fix.machine" & forks+=($!); done
for fork in "${forks[@]}"; do wait "$fork"; done
declare -A copy sealed
for fix in "${fixes[@]}"; do
    copy[$fix]=$(cat "$RESULTS/$fix.machine")
    if [ -n "$AGENT" ]; then agent_in "${copy[$fix]}" "$fix"; else inside "${copy[$fix]}" "$sites SHOP_PID=$pid sh /shop/fixes/$fix.sh"; fi & tries+=($!)
done
for try in "${tries[@]}"; do wait "$try"; done
right='' rights=0 candidates=()
for fix in "${fixes[@]}"; do
    # Our own fixes all end the queue. An agent's may not, and is judged as it is.
    now=$(until_shop "${copy[$fix]}" '.waiting == 0') || { [ -n "$AGENT" ] && now=$(shop "${copy[$fix]}" || echo '{"orders":0}'); }
    sealed[$fix]=$(save "${copy[$fix]}" "$fix") || { [ -n "$AGENT" ] || stop "the copy for $fix cannot be saved"; echo "$fix left a copy that cannot be saved"; continue; }
    undo review "${sealed[$fix]}" --json >"$RESULTS/$fix.release"
    jq -r '.releases[] | select(.route == "api.payments.example") | .body' "$RESULTS/$fix.release" >"$RESULTS/$fix.charges"
    verdict=$(node demo/verdict.ts "$orders" "$RESULTS/$fix.charges") || verdict="its charges cannot be read"
    # The charges can be right, and the rest of what would leave not: each order needs one parcel, which names the id that
    # its own charge was given, and nothing else may leave.
    if [ "$verdict" = right ] && ! jq -e --argjson orders "$ORDERS" '(.releases | length) == $orders * 2 and
        ([.releases[] | select(.route == "api.payments.example") | [(.body | fromjson | .order), .made[0]]] | sort) ==
        ([.releases[] | select(.route == "api.shipping.example") | .body | fromjson | [.order, .charge]] | sort)' "$RESULTS/$fix.release" >/dev/null
    then verdict="the charges are, the rest of what would leave is not"; fi
    if [ "$verdict" = right ] && ! whole "${copy[$fix]}" "$pid" "$ORDERS"; then verdict=$DEAD; fi
    printf '%-17s it holds %2d orders and would charge %2d times: %s\n' "$fix" "$(jq .orders <<<"$now")" "$(lines_of "$RESULTS/$fix.charges")" "$verdict"
    if [ "$verdict" = right ]; then candidates+=("$fix"); fi
done
# A shop can also have died while the others were judged.
for fix in "${candidates[@]}"; do
    if whole "${copy[$fix]}" "$pid" "$ORDERS"; then right=${right:-$fix} rights=$((rights + 1)); else echo "$fix: $DEAD"; fi
done
if [ -n "$AGENT" ]; then
    holds "a fix of an agent is right, by the customers' own orders" test "$rights" -gt 0
else
    check "one copy is right, by the customers' own orders" "1 read-comma" "$rights $right"
fi
[ -n "$right" ] || stop "without a right copy there is nothing to keep"
kept=${copy[$right]}
check "it believes that every card was good" '[]' "$(shop "$kept" | jq -c .declined)"
check "and still nobody outside has heard anything" 0 "$(heard)"
hold

say "keep that one, and kill the gateway while its payments go out"
undo review "${sealed[$right]}" --json >"$RESULTS/release.json"
manifest=$(jq -r .manifest "$RESULTS/release.json")
# An agent may have put the queue in another order.
ahead=$(jq --argjson bad "$bad" '[.releases[] | select(.route == "api.payments.example") | .body | fromjson | .order] | index($bad)' "$RESULTS/release.json")
known=$(open_now)
undo commit "${sealed[$right]}" "$manifest" >"$RESULTS/commit.said" 2>&1 &
commit=$!
until [ "$(lines_of "$paid")" -ge 3 ]; do
    kill -0 "$company" 2>/dev/null || stop "the payment company is not running: is port 9200 taken?"
    kill -0 "$commit" 2>/dev/null || stop "the commit ended early: $(cat "$RESULTS/commit.said")"
    sleep 0.02
done
sudo pkill -KILL -u virtax-undo
status=0; wait "$commit" || status=$?
holds "it was killed after $(lines_of "$paid") payments, and the commit command noticed" test "$status" != 0

say "order $bad is declined, and nobody runs a command"
back=
for _ in $(seq 300); do back=$(open_now | grep -vxF "$known" || true); [ -n "$back" ] && break; sleep 0.1; done
holds "another machine has taken the place of the one we kept" test -n "$back"
[ -n "$back" ] || stop "nothing was put back"
after=$(until_shop "$back" ".waiting == 0 and (.declined | length) > 0")
echo "$after"
check "the same process, with every order, now knows which card was declined" "$pid $ORDERS [$bad]" "$(jq -r '"\(.pid) \(.orders) \(.declined)"' <<<"$after")"
check "the company was asked for that card once" 1 "$(lines_of "$paid.declined")"
check "nobody was charged after it: that was asked for on a guess, and is discarded" "$ahead" "$(lines_of "$paid")"
hold

say "a person looks again, and releases the rest"
final=$(save "$back" final)
undo review "$final" --json >"$RESULTS/release.json"
manifest=$(jq -r .manifest "$RESULTS/release.json")
many=$(jq '.releases | length' "$RESULTS/release.json")
check "a charge and a parcel for each customer behind it, and nothing for order $bad" "$(((ORDERS - 1 - ahead) * 2)) 0" \
    "$many $(jq --argjson bad "$bad" '[.releases[] | select((.body | fromjson | .order) == $bad)] | length' "$RESULTS/release.json")"
undo commit "$final" "$manifest" >/dev/null
check "all of it is sent" "$many" "$(sent_of "$manifest")"
hold

say "what the companies wrote down themselves"
jq --argjson bad "$bad" 'map(select(.id != $bad))' "$orders" >"$RESULTS/good.json"
check "every good card is charged once, and the right amount" right "$(node demo/verdict.ts "$RESULTS/good.json" "$paid")"
check "each of these orders got one parcel, which names its true charge" "$(jq -r '"\(.order) \(.id)"' "$paid" | sort)" "$(jq -r '"\(.order) \(.charge)"' "$paid.parcels" | sort)"
check "no id that we made up ever left" 0 "$(cat "$paid" "$paid.declined" "$paid.parcels" "$paid.again" | grep -c undoid || true)"
holds "of the requests in doubt at the kill, at most one was asked for again" test "$(lines_of "$paid.again")" -le 1
rewind=$(watched | sed -n 's/.*was guessed wrong: .* in \([0-9]*\) ms$/\1/p' | tail -1)
holds "the watcher put it back" test -n "$rewind"
check "and at the first try" 0 "$(watched | grep -cE 'did not go back|is not finished|cut short' || true)"
watched | sed -n 's/.*while a program waited, in \([0-9]*\) ms$/\1/p' >"$RESULTS/saves"
saves=$(lines_of "$RESULTS/saves")

finish "$(jq -n --argjson o "$ORDERS" --argjson b "$bad" --argjson e "$each_ms" --argjson s "$saves" --argjson m "$(median <"$RESULTS/saves")" --argjson w "$(sort -n "$RESULTS/saves" | tail -1)" --argjson r "${rewind:-null}" --argjson used "$([ -z "$AGENT" ] && echo null || agents_used)" --argjson rights "$rights" \
    '{orders:$o,declined_order:$b,ms_for_each_order_on_a_guess:$e,saves_for_a_guess:$s,save_ms:{median:$m,slowest:$w},rewind_ms:$r}
    + if $used == null then {} else {fixes_by_agents:($used|length),of_them_right:$rights,agents:$used} end')"
