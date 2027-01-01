#!/usr/bin/env bash
# Kill-test 18: what a fork of a machine inherits, measured (issue #141).
#
# One machine draws N values from the kernel's pool, is checkpointed, and is forked twice. Then all three draw
# N values again. If a fork inherited its source's generator, the forks' values would repeat the source's, and
# of 4N values only N would be distinct. Ours came out different in every copy: the pool is the fork's own.
#
# The gateway's own answer to the same question is older than this test: it reads who owns the wire, not what
# the fork remembers (test/gateway.test.ts, "a fork's copied memory cannot speak for the machine it was forked from").
TEST=18-fork-honesty
source "$(dirname "$0")/lib.sh"

undo() { timeout "$(limit "$1")" sudo --preserve-env=VIRTAX_API,VIRTAX_API_KEY "$(command -v node)" src/cli.ts "$@"; }

# Writes the drawer into a machine. It seeds itself as a program that trusts the kernel would, from urandom at
# its start, and appends a line to the runs: who drew, how many, and the values themselves.
write_the_drawer() { cat <<'PROGRAM' | vx machine fs write "$1" /root/drawer.py >/dev/null
import json, os, random, sys, time
who, n, mode = sys.argv[1], int(sys.argv[2]), sys.argv[3]
rng = random.Random()
values = [rng.getrandbits(64) for _ in range(n)]
with open("/root/runs.jsonl", "a") as f:
    f.write(json.dumps({"who": who, "gen": mode, "values": values, "at": time.time()}) + "\n")
PROGRAM
}

say "one machine draws $N values from the kernel's pool, then is checkpointed and forked twice"
source_machine=$(undo start python "$(infra/image.sh library/python:3.13)" -- sleep infinity)
write_the_drawer "$source_machine"
draw "$source_machine" "$N" urandom
checkpoint=$(undo checkpoint "$source_machine" fork-from)
say "two forks, and all three draw again"
first_fork=$(undo fork "$checkpoint")
second_fork=$(undo fork "$checkpoint")
for machine in "$source_machine" "$first_fork" "$second_fork"; do
    draw "$machine" "$N" urandom
done
for machine in "$source_machine" "$first_fork" "$second_fork"; do
    inside "$machine" "cat /root/runs.jsonl" >"$RESULTS/$machine.runs"
done
values_drawn=$(cat "$RESULTS"/*.runs | jq -r 'select(.gen == "urandom") | .values[]' | sort -u | wc -l)
check "the source drew before the fork, and all three drew after it" 4 "$(cat "$RESULTS"/*.runs | sort -u | wc -l)"
check "no value came twice in the four runs of $N" "$((4 * N))" "$values_drawn"
finish "$(jq -n --argjson values "$N" --argjson distinct "$values_drawn" \
    '{values_per_draw:$values,distinct_values:$distinct}')"
