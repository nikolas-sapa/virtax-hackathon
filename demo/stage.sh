# What the demos need around their kill-test. Source it from the root of the repository; do not run it.
# shellcheck shell=bash
export RESULTS=${RESULTS:-$PWD/.results}
mkdir -p "$RESULTS"

gateway_for() { # TEST: virtax and the gateway, with the routes of that kill-test, and how to reach them
    (source killtests/routes.sh "$1"; infra/up.sh)
    # shellcheck disable=SC1091
    source "${VIRTAX_DIR:-$PWD/.virtax}/env"
}

key_for_the_gateway() { # with AGENT=yes: from here on only the gateway has the key of the real model
    [ -n "$AGENT" ] || return 0
    [ -n "${ANTHROPIC_API_KEY:-}" ] || { echo "demo: ANTHROPIC_API_KEY is not set" >&2; exit 1; }
    # Only when virtax is not here yet: it would take away the gateway of one that is.
    [ -f "${VIRTAX_DIR:-$PWD/.virtax}/env" ] || env -u ANTHROPIC_API_KEY infra/virtax-up.sh
    # shellcheck disable=SC1091
    source "${VIRTAX_DIR:-$PWD/.virtax}/env"
    MODEL_VARIABLES=$(infra/model-key.sh)
    export MODEL_VARIABLES MODEL=https://api.anthropic.com
    unset ANTHROPIC_API_KEY
}

screen_of() { # PROGRAM WHAT_IT_READS: the screen at http://127.0.0.1:8090, until this script ends
    # Away from the terminal: sudo listens to it, and would take some of the keys that a person presses for the demo.
    setsid sudo "$(command -v node)" "$1" "$2" 8090 &
    screen=$!
    trap 'sudo kill $screen 2>/dev/null || true; wait $screen 2>/dev/null || true' EXIT
    # An older screen on this port would show another run.
    until curl -fs http://127.0.0.1:8090/state >/dev/null; do
        sudo kill -0 "$screen" 2>/dev/null || { echo "demo: the screen did not start" >&2; exit 1; }
        sleep 0.2
    done
    sleep 2
    sudo kill -0 "$screen" 2>/dev/null || { echo "demo: the screen did not start: is port 8090 taken?" >&2; exit 1; }
}

it_says() { # JQ EXPECTED MEANING: what the audience has seen last must be true as well
    local seen; seen=$(curl -fs http://127.0.0.1:8090/state | jq -c "$1")
    [ "$seen" = "$2" ] || { echo "demo: the screen should say $2: $3. It says $seen" >&2; exit 1; }
    echo "PASS  the screen shows $3"
}

close_it() { [ "${REHEARSE_PAUSE:-0}" != 1 ] || read -r -p 'Press Enter to close the screen. ' _ </dev/tty; }
