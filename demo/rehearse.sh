#!/usr/bin/env bash
# The first demo, from start to end, with one command. It is kill-test 9, shown to a person: killtests/09-declined.sh does
# the work and checks every step, and this gets the gateway and the screen ready for it. The demo of the video is demo/job.sh.
#
#   demo/rehearse.sh                     straight through, with our own fixes
#   AGENT=yes demo/rehearse.sh           a real AI agent writes a fix in each copy: costs a little, and needs credentials
#   REHEARSE_PAUSE=1 demo/rehearse.sh    waits for Enter between its parts, for a person who explains them
#
# The screen is at http://127.0.0.1:8090 while it runs. If the AI is away on the day, leave AGENT out: all else is the same.
set -euo pipefail
cd "$(dirname "$0")/.."
source demo/stage.sh

gateway_for 09-declined
screen_of demo/screen.ts "$RESULTS/paid.jsonl"
killtests/09-declined.sh
it_says '[(.view.copies | length), (.view.copies | map(select(.fate == "kept")) | length), (.view.copies | map(.rewinds) | add), (.paid | length), (.declined | length)]' \
    "[3,1,1,15,1]" "three copies, one kept and put back once, 15 payments and 1 declined card"
close_it
