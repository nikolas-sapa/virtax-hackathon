# Shared by the kill-tests. Source it; do not run it.
# shellcheck shell=bash
set -euo pipefail

RESULTS=${RESULTS:-$PWD/.results}
mkdir -p "$RESULTS"
failed=0
STARTED=$(date '+%F %T')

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

median() { sort -n | awk '{v[NR]=$1} END {print (NR%2) ? v[(NR+1)/2] : (v[NR/2]+v[NR/2+1])/2}'; }

# finish [JSON]: writes the result file, with the hardware every number was measured on.
finish() {
    jq -n --arg test "$TEST" --arg at "$(date -u +%FT%TZ)" --arg kernel "$(uname -r)" \
        --arg cpu "$(sed -n 's/^model name[^:]*: //p' /proc/cpuinfo | head -1)" --arg cpus "$(nproc)" \
        --arg virt "$(systemd-detect-virt || true)" --arg virtax "$(cat "${VIRTAX_DIR:-$PWD/.virtax}/version")" \
        --arg run "${GITHUB_RUN_ID:-local}" --argjson numbers "${1:-null}" --slurpfile checks "$RESULTS/$TEST.checks" \
        '{test:$test,at:$at,run:$run,host:{cpu:$cpu,cpus:($cpus|tonumber),kernel:$kernel,virtualization:$virt},virtax:$virtax,
          pass:($checks|all(.pass)),checks:$checks,numbers:$numbers}' >"$RESULTS/$TEST.json"
    rm -f "$RESULTS/$TEST.checks"
    say "$TEST: $([ $failed = 0 ] && echo PASS || echo FAIL)"
    jq .numbers "$RESULTS/$TEST.json"
    exit $failed
}
: >"$RESULTS/$TEST.checks"
