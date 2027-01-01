#!/usr/bin/env bash
# Measures every number of the README again, on this server, with one command:
#
#   infra/up.sh && ./bench.sh
#
# It runs the random histories, then each kill-test, one after the other so that none disturbs another's timing. Only
# when all of them pass does it write to docs/bench/: the newest result of each, a copy under runs/ for the day, and
# a README.md that puts the days next to each other. What fails stays in .results/, and nothing is published.
#
# After each kill-test it removes the machines, points, disks and networks that came during it, whoever made them: the
# server must be ours alone while this runs.
#
# RUN names the run, and is today's date unless you say otherwise. A second run under one name replaces the first.
set -euo pipefail
cd "$(dirname "$0")"
stop() { echo "bench: $*" >&2; exit 1; }

RUN=${RUN:-$(date -u +%F)}
[[ $RUN =~ ^[A-Za-z0-9._-]+$ && $RUN != .* ]] || stop "RUN=$RUN cannot be the name of a folder"
[ -f "${VIRTAX_DIR:-$PWD/.virtax}/env" ] || stop "there is no virtax here. Run infra/up.sh first"
# shellcheck disable=SC1091
source "${VIRTAX_DIR:-$PWD/.virtax}/env"

# The pin is 0.1.21, in infra/virtax-up.sh and in every workflow. A fresh rerun measures nothing on a cluster of
# another version: it stops, and says so.
version=$(cat "${VIRTAX_DIR:-$PWD/.virtax}/version")
[ "$version" = "0.1.21" ] || stop "there is virtax $version here, not the pinned 0.1.21. Run infra/up.sh first"

# The kill-tests' own settings, whatever this shell has set: a number means nothing if its settings can differ.
# AGENT would put a real model, which costs money, in the place of the demo's fixes.
unset ROUNDS SAVES HISTORIES SEED TEST AGENT AGENT_MODEL WAIT PERSON_S MODEL MODEL_VARIABLES CALM GROUP PICKS SLOW_MS
export RESULTS=$PWD/.results/bench
rm -rf "$RESULTS"
mkdir -p "$RESULTS"

# Not a kill-test, because it needs no virtax. The same four seeds as in the README.
histories() (
    # shellcheck disable=SC2034  # killtests/lib.sh reads TEST
    TEST=00-histories
    # The histories run no machines behind the gateway, and the gateway the workflow set up here has no website
    # among its routes: there is nothing for a canary to attest, so none is asked of it (NO_CANARY, killtests/lib.sh).
    NO_CANARY=yes
    source killtests/lib.sh
    said=$RESULTS/histories.said
    : >"$said"
    for seed in 1000000 2000000 3000000 4000000; do
        status=0
        HISTORIES=25000 SEED=$seed node --test --test-reporter=tap test/histories.test.ts >"$RESULTS/tap" 2>&1 || status=$?
        check "25,000 histories from seed $seed, and every planted fault noticed" 0 "$status"
        [ "$status" = 0 ] || cat "$RESULTS/tap"
        cat "$RESULTS/tap" >>"$said"
    done
    faults=$(grep -c '^ok .* the checks notice a ledger with the fault' "$RESULTS/tap" || true)
    numbers=$(grep -o '{"histories":.*}' "$said" | jq -s --argjson faults "$faults" \
        '{histories: (map(.histories) | add), crashes: (map(.crashes) | add), effects_delivered: (map(.delivered) | add), said_no_by_a_person: (map(.said_no) | add), planted_faults_noticed: $faults}')
    check "all of them were counted" 100000 "$(jq .histories <<<"$numbers")"
    finish "$numbers"
)

# Sets the gateway up again when a test needs other routes, or other machines in a group, than the one before it.
# It takes half a minute. Once it said nothing for 14, and nobody could see at what: then it is stopped, and this says so.
routes=unknown
all_under() { local each; for each in $(pgrep -P "$1"); do all_under "$each"; echo "$each"; done; } # PID: whatever it started
set_up() { # TEST SECONDS
    local up left=$2 status=0
    (source killtests/routes.sh "$1"; exec infra/up.sh >"$RESULTS/up.said" 2>&1) & up=$!
    while kill -0 "$up" 2>/dev/null; do
        if [ $((left -= 1)) -lt 0 ]; then
            echo "bench: setting up the gateway for $1 is not done after $2 s. What runs now:" >&2
            ps -eo pid,ppid,etimes,stat,wchan:20,args --forest | grep -vE '\[[a-z]' | cut -c1-200 >&2
            for unit in undo-watcher virtax-worker virtax-control; do sudo journalctl -u "$unit*" -n 40 --no-pager >&2; done
            # shellcheck disable=SC2046  # one word for each process. Some are root's
            sudo kill $(all_under "$up") "$up" 2>/dev/null || true
            wait "$up" || true
            return 1
        fi
        sleep 1
    done
    wait "$up" || status=$?
    return "$status"
}
gateway_for() { # TEST
    local wanted
    wanted=$(source killtests/routes.sh "$1"; echo "${ROUTES:-} ${GROUP:-}")
    [ "$wanted" != "$routes" ] || return 0
    set_up "$1" 300 || { cat "$RESULTS/up.said" >&2; stop "the gateway could not be set up for $1"; }
    routes=$wanted
}

failed=()
tests=(00-histories)
histories || failed+=(00-histories)
measure() { # TEST [CALM]: with CALM, the test that kills nobody, for its times
    local name=$1${2:+-calm}
    tests+=("$name")
    gateway_for "$1"
    node killtests/leftovers.ts note "$RESULTS/before"
    CALM=${2:-} "killtests/$1.sh" || failed+=("$name")
    node killtests/leftovers.ts remove "$RESULTS/before" || echo "bench: could not clean up after $name" >&2
}
for script in killtests/[0-9]*.sh; do measure "$(basename "$script" .sh)"; done
measure 13-a-group yes
gateway_for 01-platform # as infra/up.sh leaves it
[ ${#failed[@]} = 0 ] || stop "NOTHING was published, because these failed: ${failed[*]}. Their results are in $RESULTS"

mkdir -p "docs/bench/runs/$RUN"
for test in "${tests[@]}"; do cp "$RESULTS/$test.json" "docs/bench/runs/$RUN/"; cp "$RESULTS/$test.json" docs/bench/; done
node killtests/table.ts docs/bench/runs >"$RESULTS/README.md"
mv "$RESULTS/README.md" docs/bench/README.md
echo "bench: all ${#tests[@]} passed. The numbers are in docs/bench/README.md"
