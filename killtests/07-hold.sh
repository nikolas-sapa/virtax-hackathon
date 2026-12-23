#!/usr/bin/env bash
# Kill-test 7: the agent sleeps while a person decides. A Python program pays one customer at a time, and waits for
# each payment to go out. While it waits we hold its machine: a checkpoint, then hibernate. The person reviews and
# commits while the machine sleeps; the payment company hears of each customer once; the machine wakes, and the same
# process pays the next customer. A call left waiting across the sleep, with the gateway killed while the machine
# sleeps, is never answered and never sent: the program sees an ordinary error, and the person's commit still sends
# the payment that was held, and wakes the machine.
TEST=07-hold
source "$(dirname "$0")/lib.sh"
ROUNDS=${ROUNDS:-6}
SITE=https://api.payments.example
world=$RESULTS/company.jsonl
: >"$world"
node killtests/world.ts 9300 "$world" &
trap 'kill %1' EXIT

undo() { timeout 120 sudo env "VIRTAX_API=$VIRTAX_API" "VIRTAX_API_KEY=$VIRTAX_API_KEY" "UNDO_CRASH_AT=${CRASH:-}" "$(command -v node)" src/cli.ts "$@"; }
gateway_pid() { pgrep -u virtax-undo | sort | tr '\n' ' '; }
phase() { vx machine get "$1" --json | jq -r .phase; }
asked() { inside "$1" "test -e /tmp/asked-$2 && echo yes || echo no"; }
paid_step() { inside "$1" "cat /tmp/paid 2>/dev/null" | jq -r .customer 2>/dev/null || true; }
wait_paid() { # MACHINE CUSTOMER: waits until the program has been paid for that customer
    for _ in $(seq 300); do [ "$(paid_step "$1")" = "$2" ] && return 0; sleep 0.05; done
    inside "$1" 'cat /tmp/payer.said 2>/dev/null' >&2 || true
    echo "the program never got to customer $2: /tmp/paid says $(paid_step "$1" 2>/dev/null || echo nothing)" >&2
    return 1
}
hold_machine() { # MACHINE LABEL: holds it, asked for until it is there
    until undo hold "$1" "$2" 2>"$RESULTS/said"; do cat "$RESULTS/said" >&2; sleep 0.2; done
}
wait_ended() { # MACHINE: waits until the call that was left waiting has given up
    for _ in $(seq 300); do [ "$(inside "$1" 'test -e /tmp/a.ended && echo yes || echo no')" = yes ] && return 0; sleep 0.05; done
    echo "the call that was left waiting never gave up" >&2
    return 1
}

say "a program that pays, and waits for each payment to go out"
machine=$(undo start python docker.io/library/python:3.13 -- sleep infinity)
cat <<'PROGRAM' | vx machine fs write "$machine" /tmp/payer.py >/dev/null
import json, os, sys, time, urllib.request
site, first, pid = sys.argv[1], int(sys.argv[2]), os.getpid()
open("/tmp/me", "w").write(str(pid))
paid, broke = [], []
while not os.path.exists("/tmp/stop"):
    customer, tries = first + len(paid), 0
    key = f"pay-{pid}-{customer}"
    body = json.dumps({"customer": customer, "euros": 5}).encode()
    sent = None
    while sent is None and not os.path.exists("/tmp/stop"):
        tries += 1
        try:
            call = urllib.request.Request(f"{site}/v1/charges", body, {"Content-Type": "application/json", "Idempotency-Key": key})
            with urllib.request.urlopen(call, timeout=5) as answer:
                said = json.load(answer)
            if said.get("status") == "held":
                open(f"/tmp/asked-{customer}", "w").close()
                time.sleep(0.1)
            elif said.get("status"):
                sent = said["status"]
            else:
                broke.append(json.dumps(said))
                time.sleep(0.05)
        except Exception as error:
            broke.append(repr(error))
            time.sleep(0.05)
    if sent is None:
        break
    json.dump({"pid": pid, "customer": customer, "status": sent, "tries": tries}, open("/tmp/paid.new", "w"))
    os.rename("/tmp/paid.new", "/tmp/paid")
    paid.append(customer)
with open("/tmp/last.new", "w") as last:
    json.dump({"pid": pid, "paid": paid, "broke": broke}, last)
os.rename("/tmp/last.new", "/tmp/last")
PROGRAM
inside "$machine" "nohup python /tmp/payer.py $SITE 1 >/tmp/payer.said 2>&1 &"
for _ in $(seq 100); do [ "$(asked "$machine" 1)" = yes ] && break; sleep 0.1; done
check "the first payment is held" yes "$(asked "$machine" 1)"
check "the company has heard nothing" 0 "$(wc -l <"$world" | tr -d ' ')"
pid=$(inside "$machine" "cat /tmp/me")

say "$ROUNDS rounds: the machine sleeps while the person decides"
saves=() sleeps=() wakes_ms=() wakes_said=()
for round in $(seq "$ROUNDS"); do
    for _ in $(seq 100); do [ "$(asked "$machine" "$round")" = yes ] && break; sleep 0.1; done
    heard=$(wc -l <"$world" | tr -d ' ')
    checkpoint=$(hold_machine "$machine" "round $round")
    read -r saved asleep < <(sed -n 's/saved in \(.*\) ms, asleep \(.*\) ms more/\1 \2/p' "$RESULTS/said")
    saves+=("$saved") sleeps+=("$asleep")
    check "round $round: the machine sleeps" hibernated "$(phase "$machine")"
    check "round $round: the company has heard nothing while it slept" "$heard" "$(wc -l <"$world" | tr -d ' ')"
    undo review "$checkpoint" --json >"$RESULTS/review-$round.json"
    began=$(now_ms)
    undo commit "$checkpoint" "$(jq -r .manifest "$RESULTS/review-$round.json")" 2>"$RESULTS/woke" >/dev/null
    wakes_said+=("$(sed -n 's/awake after \(.*\) ms.*/\1/p' "$RESULTS/woke")")
    wait_paid "$machine" "$round"
    wakes_ms+=($(($(now_ms) - began)))
    check "round $round: the same process was paid, and went on" "$pid $round" "$(inside "$machine" 'cat /tmp/paid' | jq -r '"\(.pid) \(.customer)"')"
done
inside "$machine" 'touch /tmp/stop; for _ in $(seq 100); do [ -e /tmp/last ] && break; sleep 0.1; done; cat /tmp/last' >"$RESULTS/payer-rounds.last" || echo '{"pid":0,"paid":[],"broke":[]}' >"$RESULTS/payer-rounds.last"
check "every round was paid by the same process" "$pid" "$(jq -r .pid "$RESULTS/payer-rounds.last")"

say "a call left waiting across the sleep, and the gateway killed while the machine sleeps"
sudo pkill -STOP -u virtax-undo || check "there was a gateway to stop" yes no
# The gateway is stopped, so the call waits and no answer can even be made for it. The machine sleeps with it
# waiting, and the gateway is killed: the call is lost with the gateway, and nothing can answer it, ever.
inside "$machine" "rm -f /tmp/a.ended /tmp/a.out; nohup sh -c 'curl -s --max-time 8 -H \"Content-Type: application/json\" -d \"{\\\"lost\\\":true}\" $SITE/v1/charges > /tmp/a.out; echo \$? >/tmp/a.ended' >/dev/null 2>&1 &"
sleep 1
check "left with the gateway stopped, the call still waits" waiting "$(inside "$machine" 'cat /tmp/a.ended 2>/dev/null || echo waiting')"
vx machine hibernate "$machine" --wait >/dev/null
check "the machine sleeps with the call still waiting" hibernated "$(phase "$machine")"
sudo pkill -KILL -u virtax-undo || true
back=no
for _ in $(seq 80); do undo ls >/dev/null 2>&1 && { back=yes; break; }; sleep 0.5; done
check "another gateway runs" yes "$back"
# While it sleeps nothing can even be asked of the machine, so the call waits: nothing can reach it.
check "the machine still sleeps" hibernated "$(phase "$machine")"
heard=$(wc -l <"$world" | tr -d ' ')
undo review "$checkpoint" --json >"$RESULTS/review-wake.json"
began=$(now_ms)
undo commit "$checkpoint" "$(jq -r .manifest "$RESULTS/review-wake.json")" >/dev/null
for _ in $(seq 40); do [ "$(phase "$machine")" = running ] && break; sleep 0.1; done
check "the person's commit woke the machine" running "$(phase "$machine")"
woke_virtax_ms=$(($(now_ms) - began))
wait_ended "$machine"
woke_frozen_ms=$(($(now_ms) - began))
check "the call got no answer of ours" "" "$(cat /tmp/a.out 2>/dev/null || true)"
ends=$(inside "$machine" 'cat /tmp/a.ended')
holds "the call gave up on its own time limit, an ordinary error" test "$ends" != "0"
check "and the company heard nothing for it" "$heard" "$(wc -l <"$world" | tr -d ' ')"

say "the gateway killed while the machine sleeps, and a payment held: the person commits, it goes out"
# The program asked once more the moment its last payment went out, and gave up when the test stopped it; that ask
# is still held. It is given up here, never sent: the machine is put back to the checkpoint, the same program goes
# on from where it was, and it pays that customer again; the person decides once.
machine=$(undo back "$machine" "$checkpoint" 2>"$RESULTS/said")
inside "$machine" 'rm -f /tmp/paid /tmp/asked-* /tmp/last /tmp/stop'
for _ in $(seq 100); do [ "$(asked "$machine" "$((ROUNDS + 1))")" = yes ] && break; sleep 0.1; done
check "the payment is held" yes "$(asked "$machine" "$((ROUNDS + 1))")"
crash_pid=$(inside "$machine" 'cat /tmp/me')
check "the program that pays is the one from the rounds" "$pid" "$crash_pid"
checkpoint=$(hold_machine "$machine" "after the kill")
check "the machine sleeps with the payment held" hibernated "$(phase "$machine")"
sudo pkill -KILL -u virtax-undo || check "there was a gateway to kill" yes no
back=no
for _ in $(seq 80); do undo ls >/dev/null 2>&1 && { back=yes; break; }; sleep 0.5; done
check "another gateway runs, and knows the payment and the sleep" yes "$back"
holds "the payment is still held after the kill" test "$(undo ls | grep -c ' held ' || true)" -gt 0
undo review "$checkpoint" --json >"$RESULTS/review-kill.json"
began=$(now_ms)
undo commit "$checkpoint" "$(jq -r .manifest "$RESULTS/review-kill.json")" >/dev/null
wait_paid "$machine" "$((ROUNDS + 1))"
woke_kill_ms=$(($(now_ms) - began))
check "the machine woke, the same process was paid, and went on" "$crash_pid $((ROUNDS + 1))" "$(inside "$machine" 'cat /tmp/paid' | jq -r '"\(.pid) \(.customer)"')"
inside "$machine" 'touch /tmp/stop; for _ in $(seq 100); do [ -e /tmp/last ] && break; sleep 0.1; done; cat /tmp/last' >"$RESULTS/payer-crash.last" || echo '{"pid":0,"paid":[],"broke":[]}' >"$RESULTS/payer-crash.last"

say "what the company's own log says"
# The call that was lost with the gateway was never committed, so the company never heard of it.
paid_total=$((ROUNDS + 1))
total=$(wc -l <"$world" | tr -d ' ')
check "the company heard of every customer once, in order" "$(seq "$paid_total" | md5sum)" "$(jq '.body | fromjson | .customer' "$world" | md5sum)"
check "and heard nothing else" "$paid_total" "$total"
check "the last process that paid is the one that slept through the kill" "$(jq .pid "$RESULTS/payer-crash.last")" "$crash_pid"
broke=$(jq '[.broke[]] | length' "$RESULTS/payer-rounds.last" "$RESULTS/payer-crash.last" | jq -s add)
jq -r '.broke[]' "$RESULTS/payer-rounds.last" "$RESULTS/payer-crash.last" | sort | uniq -c
check "no answer of ours that a website would not give" 0 "$(jq '[.broke[] | select(test("HTTP"))] | length' "$RESULTS/payer-rounds.last" "$RESULTS/payer-crash.last" | jq -s 'add')"
check "nothing was asked twice" 0 "$(jq '[.releases[] | select(.like)] | length' "$RESULTS/review-kill.json")"

ms() { printf '%s\n' "$@" | jq -s 'sort | {median: .[length/2|floor], slowest: .[-1], runs: length}'; }
finish "$(jq -n --argjson r "$ROUNDS" --argjson p "$paid_total" --argjson b "$broke" \
    --argjson c "$(ms "${saves[@]}")" --argjson h "$(ms "${sleeps[@]}")" --argjson g "$(ms "${wakes_ms[@]}")" \
    --argjson a "$(ms "${wakes_said[@]}")" --argjson v "$woke_virtax_ms" --argjson w "$woke_frozen_ms" --argjson k "$woke_kill_ms" \
    '{rounds:$r,customers_paid:$p,errors_seen:$b,checkpoint_ms:$c,hibernate_ms:$h,wake_to_running_ms:$a,wake_to_carrying_on_ms:$g,wake_virtax_ms:$v,frozen_call_gave_up_after_ms:$w,wake_after_gateway_kill_ms:$k}')"
