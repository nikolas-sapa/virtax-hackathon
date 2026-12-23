#!/usr/bin/env bash
# The demo, from start to end, with one command. It is kill-test 9, shown to a person: killtests/09-declined.sh does
# the work and checks every step, and this gets the gateway and the screen ready for it.
#
#   demo/rehearse.sh                     straight through, with our own fixes
#   AGENT=yes demo/rehearse.sh           a real AI agent writes a fix in each copy: costs a little, and needs credentials
#   REHEARSE_PAUSE=1 demo/rehearse.sh    waits for Enter between its parts, for a person who explains them
#
# The screen is at http://127.0.0.1:8090 while it runs. If the AI is away on the day, leave AGENT out: all else is the same.
set -euo pipefail
cd "$(dirname "$0")/.."

(source killtests/routes.sh 09-declined; infra/up.sh)
# shellcheck disable=SC1091
source "${VIRTAX_DIR:-$PWD/.virtax}/env"

export RESULTS=${RESULTS:-$PWD/.results}
mkdir -p "$RESULTS"
sudo "$(command -v node)" demo/screen.ts "$RESULTS/paid.jsonl" 8090 &
screen=$!
trap 'sudo kill $screen 2>/dev/null || true; wait $screen 2>/dev/null || true' EXIT

# An older screen on this port would show another run.
until curl -fs http://127.0.0.1:8090/state >/dev/null; do
    sudo kill -0 "$screen" 2>/dev/null || { echo "rehearse: the screen did not start" >&2; exit 1; }
    sleep 0.2
done
sleep 2
sudo kill -0 "$screen" 2>/dev/null || { echo "rehearse: the screen did not start: is port 8090 taken?" >&2; exit 1; }

killtests/09-declined.sh

# What the audience has seen last must be true as well.
seen=$(curl -fs http://127.0.0.1:8090/state |
    jq -c '[(.view.copies | length), (.view.copies | map(select(.fate == "kept")) | length), (.view.copies | map(.rewinds) | add), (.paid | length), (.declined | length)]')
[ "$seen" = "[3,1,1,15,1]" ] || { echo "rehearse: the screen should say 3 copies, 1 kept, 1 put back, 15 paid and 1 declined. It says $seen" >&2; exit 1; }
echo "PASS  the screen shows three copies, one kept and put back once, 15 payments and 1 declined card"
[ "${REHEARSE_PAUSE:-0}" != 1 ] || read -r -p 'Press Enter to close the screen. ' _ </dev/tty
