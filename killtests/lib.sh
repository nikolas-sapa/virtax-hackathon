# Shared by the kill-tests. Source it; do not run it.
# shellcheck shell=bash
set -euo pipefail

RESULTS=${RESULTS:-$PWD/.results}
mkdir -p "$RESULTS"
failed=0
STARTED=$(date '+%F %T')

# `set -e` ends a test without a word. This says where, and on what. Only the test itself: what it runs in a $(…) or in the
# background may fail on purpose.
stopped() { # STATUS LINE COMMAND
    [ "$BASH_SUBSHELL" = 0 ] || return 0
    local why="status $1"
    [ "$1" != 124 ] || why="it took longer than it may"
    echo "STOPPED  $TEST, line $2 of $(basename "${BASH_SOURCE[1]}"): $3 ($why)" >&2
}
set -E
trap 'stopped $? $LINENO "$BASH_COMMAND"' ERR

# How many seconds an `undo` may take. The start of a machine may have to fetch its image first, from the internet. Less than
# the five minutes that our workflows give a test, or nobody would hear what took so long.
limit() { if [ "$1" = start ]; then echo 240; elif [ "$1" = checkpoint ]; then echo 100; else echo 60; fi; }

say() { printf '\n== %s\n' "$*"; }
now_ms() { echo $(($(date +%s%N) / 1000000)); }

# check NAME WANTED GOT: records a pass or a fail and carries on, so one run shows everything.
check() {
    if [ "$2" = "$3" ]; then echo "PASS  $1"; else echo "FAIL  $1: wanted [$2], got [$3]"; failed=1; fi
    jq -nc --arg name "$1" --arg wanted "$2" --arg got "$3" '{name:$name,wanted:$wanted,got:$got,pass:($wanted==$got)}' >>"$RESULTS/$TEST.checks"
}
holds() { if "${@:2}"; then check "$1" yes yes; else check "$1" yes no; fi; }

inside() { vx machine exec --no-terminal "$1" -- sh -c "$2"; }
id() { jq -r .id; }

disk_from() { # IMAGE NAME
    local disk; disk=$(vx disk from-image "$1" --name "$2" --json | id)
    vx disk wait "$disk" >/dev/null
    echo "$disk"
}
boot_disk_of() { vx point get "$1" --json | jq -r '.disks[] | select(.name == "boot") | .disk'; }

# from_point POINT NAME NET [create flags...]: starts a machine from a point on a copy of its boot disk.
from_point() {
    local copy; copy=$(vx disk copy "$(boot_disk_of "$1")" --name "$2-boot" --json | id)
    vx disk wait "$copy" >/dev/null
    vx machine create "$copy" --point "$1" --name "$2" --net "eth0=$3" "${@:4}" --wait --json | id
}

# What the watcher has said since this test began: the server may have been used before.
watched() { sudo journalctl -u undo-watcher --since "$STARTED" --no-pager; }

# With REHEARSE_PAUSE=1 a person shows the test as a demo: Enter goes on to the next part.
hold() {
    [ "${REHEARSE_PAUSE:-0}" = 1 ] || return 0
    read -r -p 'Press Enter for the next part. ' _ </dev/tty
}

# With AGENT=yes the fixes are not ours: an AI agent writes one in each copy (demo/agent.ts), a different model in each.
# AGENT_MODELS names other ones than these three. Kill-test 4 can do with one, for a cheap trial.
# Without it, demo/fixes has them.
if [ -n "${AGENT:-}" ]; then read -ra fixes <<<"${AGENT_MODELS:-claude-opus-5-6 claude-sonnet-5-6 claude-haiku-5-5}"; else fixes=(restart charge-again read-comma); fi
agent_in() { # MACHINE MODEL
    # An agent that gives up has not repaired its copy, and the check of the copies will say so.
    node demo/agent.ts "$1" "$2" >"$RESULTS/$2.said" 2>"$RESULTS/$2.steps" || echo "$2 gave up: $(sed -n 's/^gave up: //p' "$RESULTS/$2.steps")"
    printf '%s: %s\n' "$2" "$(cat "$RESULTS/$2.said")"
}
# whole MACHINE PID ORDERS: its shop still runs, as the same process with every order, and nobody waits. An agent can make
# every charge right and kill the shop in the same minute: a real one did. Again when it fails, for a save pauses the machine.
# A crash that is still on its way is not seen here. The steps that follow ask the same process again, and fail then.
whole() {
    for _ in $(seq 10); do
        [ "$(shop "$1" 2>/dev/null | jq -r '"\(.pid) \(.orders) \(.waiting)"')" != "$2 $3 0" ] || return 0
        sleep 0.5
    done
    return 1
}
DEAD="its charges are right, but its shop is dead or has lost orders"
# What each agent used, for the result: {MODEL: {answers, input, …}}
agents_used() { for model in "${fixes[@]}"; do sed -n 's/^tokens: //p' "$RESULTS/$model.steps" | jq -c --arg model "$model" '{($model): .}'; done | jq -sc add; }

median() { sort -n | awk '{v[NR]=$1} END {print (NR%2) ? v[(NR+1)/2] : (v[NR/2]+v[NR/2+1])/2}'; }

# finish [JSON]: writes the result file, with the hardware every number was measured on, and the build of the
# cluster's release: the sha256 of the tarball that infra/virtax-up.sh downloaded. Empty when it is not there.
finish() {
    jq -n --arg test "$TEST" --arg at "$(date -u +%FT%TZ)" --arg kernel "$(uname -r)" \
        --arg cpu "$(sed -n 's/^model name[^:]*: //p' /proc/cpuinfo | head -1)" --arg cpus "$(nproc)" \
        --arg virt "$(systemd-detect-virt || true)" --arg virtax "$(cat "${VIRTAX_DIR:-$PWD/.virtax}/version")" \
        --arg vxbuilt "$(sha256sum "${VIRTAX_DIR:-$PWD/.virtax}/vx-linux-x86_64.tar.gz" 2>/dev/null | cut -c1-64 || true)" \
        --arg run "${GITHUB_RUN_ID:-local}" --argjson numbers "${1:-null}" --slurpfile checks "$RESULTS/$TEST.checks" \
        '{test:$test,at:$at,run:$run,host:{cpu:$cpu,cpus:($cpus|tonumber),kernel:$kernel,virtualization:$virt},virtax:$virtax,virtax_build:$vxbuilt,
          pass:($checks|all(.pass)),checks:$checks,numbers:$numbers}' >"$RESULTS/$TEST.json"
    rm -f "$RESULTS/$TEST.checks"
    say "$TEST: $([ $failed = 0 ] && echo PASS || echo FAIL)"
    jq .numbers "$RESULTS/$TEST.json"
    [ $failed != 0 ] || node "$(dirname "${BASH_SOURCE[0]}")/leftovers.ts" remove "$RESULTS/$TEST.before"
    exit $failed
}
# A test that passed takes its machines and saves away again. One that failed leaves them to be looked at.
node "$(dirname "${BASH_SOURCE[0]}")/leftovers.ts" note "$RESULTS/$TEST.before"
: >"$RESULTS/$TEST.checks"
