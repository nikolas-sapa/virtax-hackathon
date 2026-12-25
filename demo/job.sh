#!/usr/bin/env bash
# The demo of the video, from start to end, with one command: an AI agent that never waits for approval, and never does harm
# without it. It is kill-test 12, shown to a person: killtests/12-real-job.sh does the work and checks every step, and this
# gets the gateway and the screen ready for it.
#
#   demo/job.sh                                   a free stand-in plays the AI, and falls into every trap
#   AGENT=yes ANTHROPIC_API_KEY=... demo/job.sh   Claude Code with a real model: 20 to 81 cents each time, as it counts itself
#   REHEARSE_PAUSE=1 demo/job.sh                  waits for Enter between its parts, for a person who explains them
#
# The screen is at http://127.0.0.1:8090 while it runs. The job is always the same one, unless SEED names another. We chose it: the
# person's no and the bank's come near its end, so the AI does little of its work again, and the video is shorter.
set -euo pipefail
cd "$(dirname "$0")/.."
source demo/stage.sh
export SEED=${SEED:-1181} AGENT=${AGENT:-}

if [ -n "$AGENT" ]; then
    [ -n "${ANTHROPIC_API_KEY:-}" ] || { echo "demo: ANTHROPIC_API_KEY is not set" >&2; exit 1; }
    # Only when virtax is not here yet: it would take away the gateway of one that is.
    [ -f "${VIRTAX_DIR:-$PWD/.virtax}/env" ] || env -u ANTHROPIC_API_KEY infra/virtax-up.sh
    # shellcheck disable=SC1091
    source "${VIRTAX_DIR:-$PWD/.virtax}/env"
    # From here on only the gateway has the key.
    MODEL_VARIABLES=$(infra/model-key.sh)
    export MODEL_VARIABLES MODEL=https://api.anthropic.com
    unset ANTHROPIC_API_KEY
fi
gateway_for 12-real-job
# The screen must not begin with what an earlier run left here.
rm -rf "$RESULTS/job" "$RESULTS/bank.jsonl"
screen_of demo/job.ts "$RESULTS"
killtests/12-real-job.sh
it_says '[.phase, .agree, (.backs | length), .paid, .mails]' \
    "$(jq -c '.numbers | ["done", true, .passes - 1, .paid, .mails]' "$RESULTS/12-real-job${AGENT:+-real}.json")" \
    "the AI done, both sides the same, and each time it went back"
close_it
