#!/usr/bin/env bash
# A rehearsal of the live path, end to end, with no keypresses. This is the run we rehearse
# before demo day, the run a keypress-triggered demo falls back to, and the thing we would
# record as the pre-baked insurance.
#
# The beats are the demo's beats (docs/11-project-spec.md, "The demo (three minutes)"):
#   1. the gateway is up (infra/up.sh is assumed run; this script never runs it)
#   2. a shop, jammed, with 37 orders that exist only in its memory
#   3. three copies of the running machine, all at once
#   4. a fix in each copy, applied the way a presenter would: each fix script injects its
#      JavaScript into the RUNNING shop through node's own debugger (demo/live.ts). The
#      restart fix is the demo's break-and-restore: the shop comes back, and has forgotten
#      every order — which is why we copy instead.
#   5. keep the one that is right; kill the gateway while its payments go out; the payment
#      company's own log must end with 37 payments, once each, and an empty verdict
#   6. the others are gone, and the kept shop still runs, the same process
#
# It reuses the demo files as they are and the checks of killtests/lib.sh, because
# killtests/04-three-copies.sh already drives this exact path non-interactively on a real
# virtax. Nothing here is faked: every check reads a real exit code, file, or the payment
# company's own log.
#
# REHEARSE_PAUSE=1 waits for Enter between beats: that is the keypress-triggered rehearsal,
# for a presenter driving it live. Default (and CI) runs straight through.
# shellcheck shell=bash
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck disable=SC2034  # killtests/lib.sh reads TEST
TEST=rehearse
# shellcheck disable=SC1091
source killtests/lib.sh

# The shop reaches the gateway at 10.64.255.200; that is its default, and the gateway's address.
paid=$RESULTS/paid.jsonl orders=$RESULTS/orders.json
: >"$paid"
: >"$paid.again"

hold() {
    if [ "${REHEARSE_PAUSE:-0}" = 1 ]; then
        printf 'rehearse: beat done. Press Enter for the next one. ' >&2
        read -r _ </dev/tty || true
    fi
}
stop() { echo "$*" >&2; exit 1; }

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

say "the gateway is up"
# infra/up.sh brings virtax and the gateway up, and writes .virtax/env. CI runs it before
# this script. If the gateway is down, say so and stop: running it here would be a hidden
# step a rehearsal would not have.
if [ -z "${VIRTAX_API:-}" ] && [ -f "${VIRTAX_DIR:-$PWD/.virtax}/env" ]; then
    # shellcheck disable=SC1091
    source "${VIRTAX_DIR:-$PWD/.virtax}/env"
fi
[ -n "${VIRTAX_API:-}" ] || stop "no virtax environment. Run infra/up.sh and source .virtax/env first."
undo ls >/dev/null
check "the gateway answers" yes yes
hold

say "a shop, jammed, with 37 orders only in its memory"
# The payment company answers 200 ms after it was paid, so that a kill right after a payment
# finds that payment in doubt.
node demo/payments.ts 9200 "$paid" 200 &
company=$!
trap 'kill $company 2>/dev/null || true' EXIT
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
# The orders live in the process's memory: a restart would lose them, and no file has them.
customer=$(jq -r '.[0].customer' "$orders")
search() { inside "$machine" "grep -rl $customer /shop /root /tmp /var /etc /home 2>/dev/null | tr '\n' ' '"; }
inside "$machine" "echo $customer >/tmp/planted"
check "a search for a customer finds a file planted for it" "/tmp/planted " "$(search)"
inside "$machine" 'rm /tmp/planted'
check "and without that, no file of the machine has the customer" "" "$(search)"
hold

say "three copies of the running machine, all at once"
checkpoint=$(undo checkpoint "$machine" jammed 2>/dev/null)
fixes=(restart charge-again read-comma)
forks=()
for fix in "${fixes[@]}"; do undo fork "$checkpoint" >"$RESULTS/$fix.machine" & forks+=($!); done
for fork in "${forks[@]}"; do wait "$fork"; done
declare -A copy
for fix in "${fixes[@]}"; do
    copy[$fix]=$(cat "$RESULTS/$fix.machine")
    now=$(until_shop "${copy[$fix]}" '.orders >= 0')
    check "the copy for $fix is the same process with the same orders" \
        "$pid 37 $(jq .waiting <<<"$before")" \
        "$(jq -r '"\(.pid) \(.orders) \(.waiting)"' <<<"$now")"
done
hold

say "a fix in each copy, driven through demo/live.ts"
# Each fix script injects its JavaScript into the running shop through node's own debugger
# (demo/live.ts), the way a presenter would. Nothing is restarted by us: the restart fix
# does that itself, and forgets every order. That is the demo's break-and-restore.
tries=()
for fix in "${fixes[@]}"; do inside "${copy[$fix]}" "SHOP_PID=$pid sh /shop/fixes/$fix.sh" & tries+=($!); done
for try in "${tries[@]}"; do wait "$try"; done
right=
declare -A sealed
for fix in "${fixes[@]}"; do
    now=$(until_shop "${copy[$fix]}" '.waiting == 0')
    sealed[$fix]=$(undo checkpoint "${copy[$fix]}" "$fix" 2>/dev/null)
    undo review "${sealed[$fix]}" --json | jq -r '.releases[].body' >"$RESULTS/$fix.charges"
    verdict=$(node demo/verdict.ts "$orders" "$RESULTS/$fix.charges")
    printf '%-13s it holds %2d orders and would charge %2d times: %s\n' \
        "$fix" "$(jq .orders <<<"$now")" "$(wc -l <"$RESULTS/$fix.charges")" "$verdict"
    if [ "$verdict" = right ]; then right="$right$fix"; fi
done
# verdict.ts prints "right" when its verdict is empty: every customer charged once, the right amount.
check "one copy is right, by the customers' own orders" read-comma "$right"
check "the payment company has heard nothing at all" 0 "$(payments)"
hold

say "keep that one, and kill the gateway while its payments go out"
[ "$right" = read-comma ] || stop "without a right copy there is nothing to keep"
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
sent=0
for _ in $(seq 60); do sent=$(all_sent); [ "$sent" = 37 ] && break; sleep 0.5; done
check "every effect of the copy we kept is sent" 37 "$sent"
holds "another gateway finished the work" test -n "$(gateway_pid)" -a "$(gateway_pid)" != "$gateway"
sleep 1
check "the payment company made 37 payments" 37 "$(payments)"
again=$(wc -l <"$paid.again" | tr -d ' ')
check "one was in doubt at the kill, and was asked for again with its own key" 1 "$again"
check "each customer paid once, and the right amount" right "$(node demo/verdict.ts "$orders" "$paid")"
hold

say "the others are gone"
undo clean >/dev/null
ours=$(jq -nc '$ARGS.positional' --args "$machine" "${copy[@]}")
check "of the shop and its three copies, one is left" "${copy[$right]}" \
    "$(vx machine list --json | jq -r --argjson ours "$ours" '.machines[].id | select(IN($ours[]))')"
check "the shop still runs, the same process with every order" "$pid 37 0" \
    "$(shop "${copy[$right]}" | jq -r '"\(.pid) \(.orders) \(.waiting)"')"
hold

finish
