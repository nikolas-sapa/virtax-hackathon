#!/usr/bin/env bash
# Kill-test 20: what a program sees when it asks the time, on a machine that was forked while
# mid-request (issue #136).
#
# The fork-honesty probe (#141, kill-test 18) drew random values and watched about fifteen seconds.
# A virtax engineer asks the next question: a program asks for the time — does the clock of a fork
# hold at the point's instant, as a deterministic replay would want, or does it run on? This test
# watches a full minute, across the fork and under load, from both sides: what the machine's own
# kernel says (time.time()) and what the host says, answered by our clock host service
# (infra/clock.c, registered in infra/up.sh when CLOCK=yes).
#
# A machine asks the clock once a second. Then it starts an ask that holds twenty seconds — a
# request in flight — and is checkpointed and forked while it waits. The fork wakes with the ask
# still in its memory. Both machines ask again, once a second, and the middle of the minute runs
# under load, a draw from the kernel's pool in each. The checks:
#
#   - every clock, on the host and in each machine's kernel, moved strictly forward across the fork;
#   - the fork did not wake at the point's instant: its first answer is of a time after the last
#     one before it. A fork's clock is not held — a program that needs a deterministic replay
#     would need uchron's clock service, and virtax's own moment for setting one is the guest
#     service's `after-start-from-point` hook (sources/virtax-docs-services.md);
#   - the machine's time stayed near the host's, before the fork, after it, and under load — the
#     drift is in the artifact to the millisecond, not averaged away.
#
# What the ask that was in flight at the fork came back as in each machine is recorded, not
# asserted: that is the measurement the artifact is for.
TEST=20-guest-clock
source "$(dirname "$0")/lib.sh"

undo() { timeout "$(limit "$1")" sudo --preserve-env=VIRTAX_API,VIRTAX_API_KEY "$(command -v node)" src/cli.ts "$@"; }

# The clock service's address: one past the gateway (infra/up.sh, CLOCK=yes).
CLOCK_AT=10.64.255.201
# The watch: 10 asks before the fork, 50 after it, one a second — a minute across the fork.
BEFORE=${BEFORE:-10}
AFTER=${AFTER:-50}
# Drift we still call near: a machine starved of CPU could ask late. A stalled clock would blow
# far past it; a working one sits under it by orders of magnitude.
DRIFT_S=${DRIFT_S:-5}

# The probe: what the machine's own kernel says, then what the host says. PHASE names the stretch
# of the run, so the record says by itself which machine asked and when. Appends, and flushes, so
# a fork keeps the lines written before it.
write_the_probe() { cat <<'PROGRAM' | vx machine fs write "$1" /root/probe.py >/dev/null
import json, sys, time, urllib.request
addr, rounds, gap, phase = sys.argv[1], int(sys.argv[2]), float(sys.argv[3]), sys.argv[4]
out = open("/root/clock.jsonl", "a")
for i in range(rounds):
    mine = time.time()
    try:
        with urllib.request.urlopen(f"http://{addr}/now", timeout=5) as r:
            host = json.load(r)
        got = "now"
    except Exception as e:
        host, got = {}, f"error: {type(e).__name__}: {e}"
    out.write(json.dumps({"phase": phase, "i": i, "mine": mine,
                          "host": host.get("unix"), "mono": host.get("mono"), "got": got}) + "\n")
    out.flush()
    time.sleep(gap)
PROGRAM
}

# The load: the kernel's pool in a tight loop (kill-test 18's drawer), then the count of loops drawn.
write_the_load() { cat <<'PROGRAM' | vx machine fs write "$1" /root/load.py >/dev/null
import random, time
end = time.time() + 20
rng = random.Random()
n = 0
while time.time() < end:
    for _ in range(100000):
        rng.getrandbits(64)
    n += 1
with open("/root/loaded", "w") as f:
    f.write(f"{n}\n")
PROGRAM
}

# An ask that holds twenty seconds, then writes the answer or the error. The fork happens while it
# waits: even a slow checkpoint lands inside the hold, so the ask is genuinely in flight at the fork.
write_the_held() { cat <<'PROGRAM' | vx machine fs write "$1" /root/held.py >/dev/null
import sys, time, urllib.request
try:
    with urllib.request.urlopen(f"http://{sys.argv[1]}/now?wait=20", timeout=60) as r:
        body = r.read().decode()
except Exception as e:
    body = f"error: {type(e).__name__}: {e}"
open("/root/held.out", "w").write(f"{time.time()} {body}\n")
PROGRAM
}

say "one machine asks the clock $BEFORE times, then holds an ask for 20 seconds and is checkpointed and forked mid-hold"
image=$(infra/image.sh library/python:3.13)
watcher=$(undo start clockwatch "$image" -- sleep infinity)
write_the_probe "$watcher"
write_the_load "$watcher"
write_the_held "$watcher"

inside "$watcher" "rm -f /root/clock.jsonl /root/held.out /root/loaded"
inside "$watcher" "python3 /root/probe.py $CLOCK_AT $BEFORE 1 before"
before=$(inside "$watcher" "cat /root/clock.jsonl" | jq -s .)
check "the source asked $BEFORE times before the fork" "$BEFORE" "$(echo "$before" | jq length)"
check "every ask before the fork was answered" "$BEFORE" \
    "$(echo "$before" | jq '[.[] | select(.got == "now")] | length')"
check "the host's answers before the fork came strictly forward" "true" \
    "$(echo "$before" | jq '[.[] | select(.host != null)] | (([.[].host] | sort) == [.[].host]) and (([.[].host] | unique | length) == ([.[].host] | length))')"
check "the machine's own clock before the fork came strictly forward" "true" \
    "$(echo "$before" | jq '[.[] | select(.host != null)] | (([.[].mine] | sort) == [.[].mine]) and (([.[].mine] | unique | length) == ([.[].mine] | length))')"

# The ask in flight, and the fork inside its twenty seconds.
inside "$watcher" "nohup python3 /root/held.py $CLOCK_AT >/root/held.log 2>&1 &"
sleep 2
say "the checkpoint and the fork, while the held ask is in flight"
checkpoint=$(undo checkpoint "$watcher" fork-from)
forked=$(undo fork "$checkpoint")

# Both keep asking, once a second, and the middle of the minute runs under load in both.
inside "$watcher" "nohup python3 /root/probe.py $CLOCK_AT $AFTER 1 after >/root/probe.log 2>&1 &"
inside "$forked" "nohup python3 /root/probe.py $CLOCK_AT $AFTER 1 fork >/root/probe.log 2>&1 &"
sleep 5
inside "$watcher" "nohup python3 /root/load.py >/root/load.log 2>&1 &"
inside "$forked" "nohup python3 /root/load.py >/root/load.log 2>&1 &"

for _ in $(seq 90); do
    lines=$(inside "$watcher" "wc -l < /root/clock.jsonl" 2>/dev/null || echo 0)
    flines=$(inside "$forked" "wc -l < /root/clock.jsonl" 2>/dev/null || echo 0)
    [ "$lines" -ge "$((BEFORE + AFTER))" ] && [ "$flines" -ge "$((BEFORE + AFTER))" ] && break
    sleep 2
done
inside "$watcher" "cat /root/clock.jsonl" >"$RESULTS/clock.jsonl"
inside "$watcher" "cat /root/held.out 2>/dev/null || cat /root/held.log" >"$RESULTS/held-source.txt" || true
inside "$forked" "cat /root/clock.jsonl" >"$RESULTS/clock-fork.jsonl" || echo "" >"$RESULTS/clock-fork.jsonl"
inside "$forked" "cat /root/held.out 2>/dev/null || cat /root/held.log" >"$RESULTS/held-fork.txt" || true

after_source=$(jq -s '[.[] | select(.phase == "after")]' "$RESULTS/clock.jsonl")
fork_asks=$(jq -s '[.[] | select(.phase == "fork")]' "$RESULTS/clock-fork.jsonl")
last_before=$(echo "$before" | jq '[.[] | select(.host != null)] | .[-1].host')

check "the source asked $AFTER times after the fork, all answered" "$AFTER" \
    "$(echo "$after_source" | jq '[.[] | select(.got == "now")] | length')"
check "the fork asked $AFTER times, all answered" "$AFTER" \
    "$(echo "$fork_asks" | jq '[.[] | select(.got == "now")] | length')"
check "the host's answers after the fork came strictly forward, in the source and in the fork" "true true" \
    "$(echo "$after_source" | jq '(([.[].host] | sort) == [.[].host]) and (([.[].host] | unique | length) == ([.[].host] | length))') $(echo "$fork_asks" | jq '(([.[].host] | sort) == [.[].host]) and (([.[].host] | unique | length) == ([.[].host] | length))')"
check "the machines' own clocks after the fork came strictly forward" "true true" \
    "$(echo "$after_source" | jq '(([.[].mine] | sort) == [.[].mine]) and (([.[].mine] | unique | length) == ([.[].mine] | length))') $(echo "$fork_asks" | jq '(([.[].mine] | sort) == [.[].mine]) and (([.[].mine] | unique | length) == ([.[].mine] | length))')"

holds "the fork's first answer is of a time after the last one before the fork: its clock did not hold at the point's instant" \
    test "$(echo "$fork_asks" | jq --argjson b "$last_before" '.[0].host > $b')" = true

# Drift: how far the machine's kernel clock was from the host's, at every ask.
drift_before=$(echo "$before" | jq '[.[] | select(.host != null) | ((.mine - .host) * 1000 | round / 1000 | abs)] | max')
drift_source=$(echo "$after_source" | jq '[.[] | select(.host != null) | ((.mine - .host) * 1000 | round / 1000 | abs)] | max')
drift_fork=$(echo "$fork_asks" | jq '[.[] | select(.host != null) | ((.mine - .host) * 1000 | round / 1000 | abs)] | max')
holds "the source's clock stayed within $DRIFT_S s of the host's, before and after the fork and under load" \
    awk -v a="$drift_before" -v b="$drift_source" -v cap="$DRIFT_S" 'BEGIN { exit !(a <= cap && b <= cap) }'
holds "the fork's clock stayed within $DRIFT_S s of the host's" \
    awk -v a="$drift_fork" -v cap="$DRIFT_S" 'BEGIN { exit !(a <= cap) }'

# How far the fork's first answer is past the point's instant, and what the ask in flight came back as.
jump=$(echo "$fork_asks" | jq --argjson before "$last_before" '.[0].host - $before')
say "the held ask, in the source:"; sed 's/^/  /' "$RESULTS/held-source.txt" || true
say "the held ask, in the fork:"; sed 's/^/  /' "$RESULTS/held-fork.txt" || true
fork_held_answered=no
grep -q '"unix":' "$RESULTS/held-fork.txt" && fork_held_answered=yes

# The load was real: both machines drew while the clocks were watched.
loaded_source=$(inside "$watcher" "cat /root/loaded 2>/dev/null || echo 0")
loaded_fork=$(inside "$forked" "cat /root/loaded 2>/dev/null || echo 0")
check "the load drew in the source and in the fork while the watch ran" "yes yes" \
    "$([ "${loaded_source:-0}" -gt 0 ] && echo yes || echo no) $([ "${loaded_fork:-0}" -gt 0 ] && echo yes || echo no)"

finish "$(jq -n --argjson before "$BEFORE" --argjson after "$AFTER" \
    --argjson last_host_time_before_fork "$last_before" --argjson fork_first_answer_past_point_s "$jump" \
    --argjson drift_before_s "$drift_before" --argjson drift_source_after_s "$drift_source" --argjson drift_fork_s "$drift_fork" \
    --argjson held_in_source "$(head -c 300 "$RESULTS/held-source.txt" | tr -d '\n' | jq -Rs .)" \
    --argjson held_in_fork "$(head -c 300 "$RESULTS/held-fork.txt" | tr -d '\n' | jq -Rs .)" \
    --arg fork_held_ask_got_an_answer "$fork_held_answered" \
    --argjson load_loops_in_source "$loaded_source" --argjson load_loops_in_fork "$loaded_fork" \
    '{asks_before_fork:$before,asks_after_fork:$after,last_host_time_before_fork:$last_host_time_before_fork,
      fork_first_answer_past_point_s:$fork_first_answer_past_point_s,
      machine_vs_host_drift_s:{before_fork:$drift_before_s,source_after_fork:$drift_source_after_s,fork:$drift_fork_s},
      held_ask_in_source:$held_in_source,held_ask_in_fork:$held_in_fork,fork_held_ask_got_an_answer:$fork_held_ask_got_an_answer,
      load_loops_in_20s:{source:$load_loops_in_source,fork:$load_loops_in_fork}}')"
