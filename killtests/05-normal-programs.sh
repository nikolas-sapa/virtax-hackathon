#!/usr/bin/env bash
# Kill-test 5: programs that know nothing of us. curl, wget, Python and Node call a website over HTTPS as they always
# do. Then a Python loop calls it without pause, with no key and no time limit, and tries again when a call breaks,
# while we checkpoint and undo its machine. The website must hear nothing before we commit, and then every step once.
TEST=05-normal-programs
source "$(dirname "$0")/lib.sh"
ROUNDS=${ROUNDS:-12}
SITE=https://api.payments.example
world=$RESULTS/website.jsonl
: >"$world"
node killtests/world.ts 9300 "$world" &
trap 'kill %1' EXIT

undo() { UNDO_CRASH_AT=${CRASH:-} timeout "$(limit "$1")" sudo --preserve-env=VIRTAX_API,VIRTAX_API_KEY,UNDO_CRASH_AT "$(command -v node)" src/cli.ts "$@"; }
commit() { # MACHINE LABEL: checkpoints it and releases everything
    local checkpoint; checkpoint=$(save "$1" "$2")
    undo review "$checkpoint" --json >"$RESULTS/$2.json"
    undo commit "$checkpoint" "$(jq -r .manifest "$RESULTS/$2.json")" >/dev/null
}
save() { # MACHINE LABEL: a checkpoint, asked for until it is there
    until undo checkpoint "$1" "$2" 2>"$RESULTS/said"; do cat "$RESULTS/said" >&2; sleep 0.2; done
}

say "programs exactly as they come"
machine=$(undo start python "$(infra/image.sh library/python:3.13)" -- sleep infinity)
node=$(undo start node "$(infra/image.sh library/node:24-alpine)" -- sleep infinity)
try() { check "$1 is told that it is held" held "$(inside "$2" "$3" 2>&1 | grep -o '{.*}' | jq -r .status 2>/dev/null || true)"; }
try curl "$machine" "curl -sS -d euros=1 $SITE/v1/charges"
try wget "$machine" "wget -q -O - --post-data euros=2 $SITE/v1/charges"
try "Python, its own library" "$machine" "python -c 'import urllib.request as u; print(u.urlopen(\"$SITE/v1/charges\", b\"euros=3\").read().decode())'"
try "curl, with a file that is not text" "$machine" "head -c 1000 /dev/zero | curl -sS -T - $SITE/v1/files/4"
try "Node" "$node" "node -e 'fetch(\"$SITE/v1/charges\", { method: \"POST\", body: \"euros=5\" }).then((r) => r.text()).then(console.log)'"
check "a website we do not hold stays closed" closed "$(inside "$machine" 'curl -s -m 3 https://example.com >/dev/null && echo open || echo closed')"
check "reading from the website is refused, not faked" 403 "$(inside "$machine" "curl -s -o /dev/null -w '%{http_code}' $SITE/v1/balance")"
check "the website has heard nothing" 0 "$(wc -l <"$world")"
commit "$machine" programs
commit "$node" node
check "after the commits it got what each program sent" "POST /v1/charges euros=1;POST /v1/charges euros=2;POST /v1/charges euros=3;PUT /v1/files/4 1000 bytes;POST /v1/charges euros=5;" \
    "$(jq -r '"\(.method) \(.path) \(if .path == "/v1/files/4" then "\(.body | length) bytes" else .body end)"' "$world" | tr '\n' ';')"

cat <<'PROGRAM' | vx machine fs write "$machine" /tmp/loop.py >/dev/null
import json, os, statistics, sys, time, urllib.request
step, broke, took = 1, [], []
while not os.path.exists("/tmp/stop"):
    began = time.monotonic()
    call = urllib.request.Request(sys.argv[1], json.dumps({"step": step}).encode(), {"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(call) as answer:
            answer.read()
        took.append((time.monotonic() - began) * 1000)
        step += 1
    except OSError as error:
        broke.append(repr(error))
        time.sleep(0.05)
with open("/tmp/last.new", "w") as last:
    json.dump({"steps": step - 1, "broke": broke, "median_ms": round(statistics.median(took), 1)}, last)
os.rename("/tmp/last.new", "/tmp/last")
PROGRAM
begin() { inside "$machine" "rm -f /tmp/stop /tmp/last; nohup python /tmp/loop.py $1 >/tmp/said 2>&1 &"; }
finished() { # NAME: stops the loop, and prints what it remembers. One that hangs never gets there.
    inside "$machine" 'touch /tmp/stop; for _ in $(seq 100); do [ -e /tmp/last ] && break; sleep 0.1; done; cat /tmp/last' >"$RESULTS/$1.last" || echo '{"steps":"it hangs","broke":[]}' >"$RESULTS/$1.last"
}

say "$ROUNDS rounds of checkpoint and undo, killing the undo command in half of them"
: >"$world"
begin "$SITE/v1/charges"
echo "it runs"
saves=() backs=()
for round in $(seq "$ROUNDS"); do
    sleep 0.3
    checkpoint=$(save "$machine" "round $round")
    saves+=("$(sed -n 's/saved in \(.*\) ms/\1/p' "$RESULTS/said")")
    sleep 0.3
    case $((round % 4)) in 1) crash=undo-created ;; 3) crash=undo-fenced ;; *) crash= ;; esac
    [ -z "$crash" ] || CRASH=$crash undo back "$machine" "$checkpoint" >/dev/null 2>&1 || true
    machine=$(undo back "$machine" "$checkpoint" 2>"$RESULTS/said")
    [ -n "$crash" ] || backs+=("$(sed -n 's/running again after \(.*\) ms/\1/p' "$RESULTS/said")")
    echo "round $round: saved in ${saves[-1]} ms, $(tail -1 "$RESULTS/said")"
    if grep "may still be open" "$RESULTS/said"; then check "round $round: old connections were closed" yes no; fi
done
finished loop
steps=$(jq -r .steps "$RESULTS/loop.last") broke=$(jq '.broke | length' "$RESULTS/loop.last")
jq -r '.broke[]' "$RESULTS/loop.last" | sort | uniq -c
holds "it still runs, and got to step $steps" test "$steps" -gt "$ROUNDS"
holds "copies did wake in the middle of a call, $broke times" test "$broke" -gt 0
check "and never saw an answer of ours that a website would not give" 0 "$(jq '[.broke[] | select(test("HTTP"))] | length' "$RESULTS/loop.last")"
check "the website has heard nothing" 0 "$(wc -l <"$world")"
commit "$machine" loop
check "the website got steps 1 to $steps, once each and in order" "$(seq "$steps" | md5sum)" "$(jq '.body | fromjson | .step' "$world" | md5sum)"
check "and nothing was held twice" 0 "$(jq '[.releases[] | select(.like)] | length' "$RESULTS/loop.json")"
discarded=$(undo ls | grep -c ' discarded ' || true)
holds "the undos discarded something" test "$discarded" -gt 0

say "the same loop, while the gateway is killed: what is asked for twice must be marked"
: >"$world"
begin "$SITE/v2/charges"
for kill in 1 2 3; do
    sleep 1
    sudo pkill -KILL -u virtax-undo || check "there was a gateway to kill" yes no
    # virtax starts it again after a second, and after longer when that happens often.
    back=no
    for _ in $(seq 80); do undo ls >/dev/null 2>&1 && { back=yes; break; }; sleep 0.5; done
    check "kill $kill: another gateway runs" yes "$back"
done
sleep 1
finished killed
steps_killed=$(jq -r .steps "$RESULTS/killed.last")
commit "$machine" killed
check "the website got every step from 1 to $steps_killed" "$(seq "$steps_killed" | md5sum)" "$(jq '.body | fromjson | .step' "$world" | uniq | md5sum)"
twice=$(($(wc -l <"$world") - steps_killed))
check "and each that came twice was marked for the reviewer" "$twice" "$(jq '[.releases[] | select(.like)] | length' "$RESULTS/killed.json")"

say "why a copy must close old connections: a call that is waiting when the point is taken"
sudo pkill -STOP -u virtax-undo
inside "$machine" "nohup sh -c 'curl -s -d waits=1 $SITE/v3 >/dev/null; echo \$? >/tmp/ended' >/dev/null 2>&1 &"
sleep 1
point=$(vx machine capture "$machine" --name waiting --json | id)
vx point wait "$point" >/dev/null
sudo pkill -CONT -u virtax-undo
net=$(vx network create --name plain --json | id)
plain=$(from_point "$point" plain "$net" --egress eth0=none)
sleep 5
check "left alone, it still waits after 5 seconds" waiting "$(inside "$plain" 'cat /tmp/ended 2>/dev/null || echo waiting')"
check "our helper closes that one connection" 1 "$(vx machine exec --no-terminal "$plain" -- /etc/undo/cut)"
sleep 0.5
holds "and the program goes on, with an error" test "$(inside "$plain" 'cat /tmp/ended 2>/dev/null || echo waiting')" -gt 0

ms() { printf '%s\n' "$@" | jq -s 'sort | {median: .[length/2|floor], slowest: .[-1], runs: length}'; }
finish "$(jq -n --argjson r "$ROUNDS" --argjson l "$steps" --argjson d "$discarded" --argjson b "$broke" --argjson s "$(ms "${saves[@]}")" --argjson u "$(ms "${backs[@]}")" \
    --argjson m "$(jq .median_ms "$RESULTS/loop.last")" --argjson k "$steps_killed" --argjson t "$twice" \
    '{rounds:$r,steps_committed:$l,effects_discarded:$d,calls_broken_by_undos:$b,checkpoint_ms:$s,undo_to_running_ms:$u,call_ms_median:$m,gateway_kills:3,steps_with_gateway_kills:$k,asked_twice_and_marked:$t}')"
