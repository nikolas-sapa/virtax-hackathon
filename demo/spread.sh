#!/usr/bin/env bash
# The demo with four machines, from start to end, with one command: an AI is told something false, three other machines act on
# it, and it is undone in every one that could have heard of it, and in no other. It is kill-test 15, shown to a person:
# killtests/15-a-person-picks.sh does the work and checks every step, and this gets the gateway and the screen ready for it.
#
#   demo/spread.sh                                   asks which payment the bank shall refuse, once all four have acted
#   PICK=2 demo/spread.sh                            that one, and asks nothing: 1 the bicycle, 2 the helmet, 3 the repair
#   REHEARSE_PAUSE=1 demo/spread.sh                  waits for Enter between its parts, for a person who explains them
#   AGENT=yes ANTHROPIC_API_KEY=... demo/spread.sh   Claude Code with a real model, which costs money. Without it a free stand-in plays the AI
#
# The screen is at http://127.0.0.1:8090 while it runs. Who goes back depends on the pick, and nobody knows it before.
set -euo pipefail
cd "$(dirname "$0")/.."
source demo/stage.sh
export AGENT=${AGENT:-} PICKS=${PICK:-ask}
[[ $PICKS =~ ^([123]|ask)$ ]] || { echo "demo: PICK is 1, 2 or 3" >&2; exit 1; }
[ "$PICKS" != ask ] || { : </dev/tty; } 2>/dev/null || { echo "demo: there is nobody to ask here, so name one: PICK=2 demo/spread.sh" >&2; exit 1; }
# Slow enough to be seen: each company outside takes a second to answer.
export SLOW_MS=${SLOW_MS:-1000}

key_for_the_gateway
gateway_for 15-a-person-picks
# The screen must not begin with what an earlier run left here.
rm -rf "$RESULTS/pick" "$RESULTS/bank.jsonl" "$RESULTS/bank.jsonl.refuse"
screen_of demo/spread.ts "$RESULTS"
killtests/15-a-person-picks.sh
went=$(jq -c '.numbers.picks[0] | [.refused, .went_back]' "$RESULTS/15-a-person-picks${AGENT:+-real}.json")
it_says '[.phase, .agree, .picked, ([.columns[] | select(.backs > 0)] | length)]' "$(jq -c '["done", true, .[0], .[1]]' <<<"$went")" \
    "everything done, every machine believing what is true, and only those that could have heard gone back"
close_it
