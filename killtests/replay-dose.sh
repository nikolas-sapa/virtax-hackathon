#!/usr/bin/env bash
# Runs the committed fuzz dose again, from the committed seeds alone, and compares (#130). No virtax, no
# server: the dose is a pure function of its seeds, so the same seeds run anywhere must say what was
# committed — the same raw line for each seed, and the same totals when the lines are added up. What
# cannot be made again is not a result; it is a memory of a run someone made by hand once.
#
#   killtests/replay-dose.sh docs/bench/runs/2027-01-01
#
# The seeds, the dose per seed and the commands come from the folder's manifest.json; the committed raw
# lines and result files are what the fresh run must agree with.
set -euo pipefail
cd "$(dirname "$0")/.."

folder=${1:?usage: killtests/replay-dose.sh <run folder that has raw/ and manifest.json>}
manifest="$folder/manifest.json"
[ -f "$manifest" ] || { echo "no manifest.json in $folder" >&2; exit 1; }
seeds=$(jq -r '.parts[] | select(.seeds) | .seeds[]' "$manifest" | sort -un)
[ -n "$seeds" ] || { echo "$manifest names no seeds to run again" >&2; exit 1; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failed=0

# The raw line a dose run prints into its tap stream, as a file of its own.
line_of() { grep -m1 '^# {' "$1" | sed 's/^# //'; }

# same_file MINE THEIRS WHAT: two JSON files say the same thing, word for word.
same_file() {
    if ! diff <(jq -S . "$1") <(jq -S . "$2") >"$work/diff"; then
        echo "FAIL  $3: what was run again says something else:" >&2
        cat "$work/diff" >&2
        failed=1
    else
        echo "PASS  $3"
    fi
}

# same_total FILES SUMMED-FIELD COMMITTED-FILE COMMITTED-FIELD LABEL: the fresh lines, added up, are
# what the committed result says.
same_total() {
    local got said
    # $1 is a glob of the fresh lines: it must stay unquoted, so the shell counts them.
    # shellcheck disable=SC2086
    got=$(jq -s "map(.$2) | add" $1)
    said=$(jq -r '(.numbers // .)["'"$4"'"]' "$3")
    if [ "$got" = "$said" ]; then echo "PASS  $5 ($said)"
    else echo "FAIL  $5: the run again adds up to $got, the committed file says $said" >&2; failed=1; fi
}

for seed in $seeds; do
    echo "== seed $seed, again"
    HISTORIES=25000 SEED="$seed" node --test --test-reporter=tap test/histories.test.ts 2>&1 | tee "$work/histories-$seed.tap" >/dev/null
    line_of "$work/histories-$seed.tap" >"$work/again-histories-$seed.json"
    same_file "$work/again-histories-$seed.json" "$folder/raw/seed-$seed.json" \
        "seed $seed: 25,000 histories, the same raw line as committed"

    HISTORIES=18000 SEED="$seed" node --test --test-reporter=tap test/group.test.ts 2>&1 | tee "$work/group-$seed.tap" >/dev/null
    line_of "$work/group-$seed.tap" >"$work/again-group-$seed.json"
    same_file "$work/again-group-$seed.json" "$folder/raw/group/seed-$seed.json" \
        "seed $seed: 18,000 of a group, the same raw line as committed"
done

echo "== the totals, from the lines of this run alone"
same_total "$work/again-histories-*.json" histories "$folder/00-histories.json" histories \
    "histories, all seeds together"
same_total "$work/again-histories-*.json" crashes "$folder/00-histories.json" crashes \
    "crashes"
same_total "$work/again-histories-*.json" delivered "$folder/00-histories.json" effects_delivered \
    "effects delivered"
same_total "$work/again-histories-*.json" said_no "$folder/00-histories.json" said_no_by_a_person \
    "said no by a person"
same_total "$work/again-histories-*.json" remembered "$folder/00-histories.json" guesses_remembered \
    "guesses remembered"
same_total "$work/again-group-*.json" histories "$folder/group-histories.json" histories \
    "histories of the group, all seeds together"
same_total "$work/again-group-*.json" machines_back "$folder/group-histories.json" machines_put_back \
    "machines put back"
same_total "$work/again-group-*.json" crashes "$folder/group-histories.json" crashes \
    "crashes of the group"

[ $failed = 0 ] && echo "the dose, made again: everything as committed" || echo "the dose, made again: it does not all agree" >&2
exit $failed
