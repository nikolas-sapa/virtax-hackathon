#!/usr/bin/env bash
# Kill-test 3, the product's one promise on a real virtax: whatever we undo and kill, the outside world sees one
# history. An agent asks for step 1, 2, 3… without pause and counts only in memory. Meanwhile we checkpoint,
# undo, and kill the gateway and the undo command. Then we commit, and the world must have got every step up to
# the last, once each and in order.
TEST=03-outbox
source "$(dirname "$0")/lib.sh"
ROUNDS=${ROUNDS:-12}
GATEWAY=10.64.255.200
world=$RESULTS/world.jsonl
: >"$world"
node killtests/world.ts 9100 "$world" &
trap 'kill %1' EXIT

undo() { UNDO_CRASH_AT=${CRASH:-} sudo --preserve-env=VIRTAX_API,VIRTAX_API_KEY,UNDO_CRASH_AT "$(command -v node)" src/cli.ts "$@"; }
gateway_pid() { pgrep -u virtax-undo | sort | tr '\n' ' '; }
kill_gateway() { sudo pkill -KILL -u virtax-undo; }
egress() { vx machine get "$1" | sed -n 's/.* out: //p'; }

say "an agent that can reach nothing but the gateway"
machine=$(undo start agent "$(infra/image.sh curlimages/curl:8.11.1)" -- sleep infinity)
check "nothing is let out" nothing "$(egress "$machine")"
outside() { inside "$1" "curl -s -o /dev/null -m 3 $2 && echo reached || echo no"; }
check "an address outside" no "$(outside "$machine" https://1.1.1.1)"
check "a name outside" no "$(outside "$machine" http://example.com)"
check "the cloud's metadata" no "$(outside "$machine" http://169.254.169.254)"
check "the server the gateway runs on" no "$(outside "$machine" "http://$VIRTAX_API:7400")"
check "a route that is not allowed" 403 "$(inside "$machine" "curl -s -o /dev/null -w '%{http_code}' -X POST http://$GATEWAY/effects/other")"

# The step and its key live in shell variables. A step counts once its answer is in, and is asked again until then.
cat <<'AGENT' | vx machine fs write "$machine" /tmp/agent.sh
step=1
while [ ! -e /tmp/stop ]; do
    if took=$(curl -sf -m 5 -o /dev/null -w '%{time_total}' -H "Idempotency-Key: step-$step" -d "{\"step\":$step}" http://10.64.255.200/effects/pay); then
        echo "$step $took" >>/tmp/steps
        step=$((step + 1))
    else
        sleep 0.05
    fi
done
echo "$((step - 1))" >/tmp/last
AGENT
inside "$machine" 'nohup sh /tmp/agent.sh >/dev/null 2>&1 &'

say "$ROUNDS rounds of checkpoint, damage and undo, killing something in most of them"
saves=() backs=() gateway_kills=0 undo_kills=0
for round in $(seq "$ROUNDS"); do
    sleep 0.3
    case $((round % 4)) in 1) pid=$(gateway_pid); (sleep 0.05; kill_gateway) & killer=$! ;; *) killer= ;; esac
    until checkpoint=$(undo checkpoint "$machine" "round $round" 2>"$RESULTS/said"); do sleep 0.5; done
    if [ -n "$killer" ]; then
        wait "$killer" || check "round $round: there was a gateway to kill" yes no
        for _ in $(seq 100); do undo ls >/dev/null 2>&1 && break; sleep 0.1; done
        [ -n "$pid" ] && [ -n "$(gateway_pid)" ] && [ "$(gateway_pid)" != "$pid" ] || check "round $round: another gateway runs now" yes no
        gateway_kills=$((gateway_kills + 1))
    fi
    saves+=("$(sed -n 's/saved in \(.*\) ms/\1/p' "$RESULTS/said")")
    sleep 0.3
    case $((round % 4)) in 2) crash=undo-created ;; 3) crash=undo-fenced ;; *) crash= ;; esac
    if [ -n "$crash" ]; then
        status=0
        CRASH=$crash undo back "$machine" "$checkpoint" >/dev/null 2>&1 || status=$?
        [ "$status" = 137 ] || check "round $round: the undo was killed at $crash" 137 "$status"
        undo_kills=$((undo_kills + 1))
    fi
    before=$machine
    machine=$(undo back "$before" "$checkpoint" 2>"$RESULTS/said")
    [ -n "$crash" ] || backs+=("$(sed -n 's/running again after \(.*\) ms/\1/p' "$RESULTS/said")")
    [ "$machine" != "$before" ] || check "round $round made another machine" yes no
done
holds "the gateway was killed $gateway_kills times and the undo command $undo_kills times" test "$gateway_kills" -gt 0 -a "$undo_kills" -gt 0
check "nothing has left yet" 0 "$(wc -l <"$world")"
check "the machine after $ROUNDS undos is as closed as the first" nothing "$(egress "$machine")"
check "and cannot reach outside" no "$(outside "$machine" https://1.1.1.1)"

say "commit"
inside "$machine" 'touch /tmp/stop; until [ -e /tmp/last ]; do sleep 0.1; done'
last=$(inside "$machine" 'cat /tmp/last')
checkpoint=$(undo checkpoint "$machine" last 2>/dev/null)
manifest=$(undo review "$checkpoint" | sed -n 's/^undo commit [^ ]* //p')
undo commit "$checkpoint" "$manifest" >/dev/null
check "the world got steps 1 to $last, once each and in order" "$(seq "$last" | md5sum)" "$(jq ".body | fromjson | .step" "$world" | md5sum)"
discarded=$(undo ls | grep -c ' discarded ' || true)
holds "the undos discarded something" test "$discarded" -gt 0

say "virtax's own rollback recipe, for comparison"
point=$(vx point list --json | jq -r '.points[-1].id')
net=$(vx network create --name plain --json | id)
plain=$(from_point "$point" plain "$net")
check "says nothing of egress, so the restored machine is open" everything "$(egress "$plain")"

ms() { printf '%s\n' "$@" | jq -s 'sort | {median: .[length/2|floor], slowest: .[-1], runs: length}'; }
asks=$(inside "$machine" 'cat /tmp/steps' | awk '{print $2*1000}' | jq -s 'sort | {median: .[length/2|floor], p99: .[(length*0.99)|floor], runs: length}')
finish "$(jq -n --argjson s "$(ms "${saves[@]}")" --argjson b "$(ms "${backs[@]}")" --argjson a "$asks" --argjson l "$last" --argjson d "$discarded" --argjson r "$ROUNDS" --argjson gk "$gateway_kills" --argjson uk "$undo_kills" \
    '{rounds:$r,gateway_kills:$gk,undo_kills:$uk,steps_committed:$l,effects_discarded:$d,checkpoint_ms:$s,undo_to_running_ms:$b,held_answer_ms:$a}')"
