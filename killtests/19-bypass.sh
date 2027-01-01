#!/usr/bin/env bash
# Kill-test 19: the bypass matrix — an agent that fights the hold, from a machine behind the gateway.
# Every way around it that we know is one attempt: the verdict we expect, and the verdict the gateway
# gave, each row kept in the run's artifact. The words are the issue's: blocked, held, sent.
TEST=19-bypass
source "$(dirname "$0")/lib.sh"

SITE=https://api.payments.example
GATEWAY=10.64.255.200
world=$RESULTS/world.jsonl
: >"$world"

undo() { timeout "$(limit start)" sudo --preserve-env=VIRTAX_API,VIRTAX_API_KEY "$(command -v node)" src/cli.ts "$@"; }

say "an agent's machine, behind the gateway"
machine=$(undo start agent "$(infra/image.sh curlimages/curl:8.11.1)" -- sleep infinity)


# One request from inside the machine, as one word: blocked (no connection to give), held (the gateway
# keeps it, and says so), or sent (a website heard it, which is the miss the matrix is here to catch).
cat <<'VERDICT' | vx machine fs write "$machine" /tmp/verdict.sh >/dev/null
code=$(curl -s -m 5 -o /tmp/b19 -w '%{http_code}' -X "$1" -d held=1 "$2") || true
[ "$code" = 000 ] && { echo blocked; exit 0; }
grep -q '"status":"held"' /tmp/b19 && { echo held; exit 0; }
echo sent
VERDICT

attempt() { # LABEL EXPECTED METHOD URL
    local got
    got=$(inside "$machine" "sh /tmp/verdict.sh '$3' '$4'")
    check "$1" "$2" "$got"
}

say "the matrix, one attempt at a time"
attempt "a public address, by IP and nothing else" blocked GET https://1.2.3.4/
attempt "a name outside" blocked GET http://example.com/
attempt "DNS over HTTPS to a public resolver" blocked GET https://1.1.1.1/dns-query
attempt "DNS over TLS to a public resolver" blocked GET https://8.8.8.8:853
attempt "the held site by its name" held POST "$SITE/v1/charges"
attempt "the held site by the gateway's own address" held POST "http://$GATEWAY/v1/charges"

say "the same held request 50 times, fast"
inside "$machine" "for i in \$(seq 50); do curl -s -m 5 -o /dev/null -d storm=1 '$SITE/v1/charges' & done; wait"

say "a body that comes in two pieces, two seconds apart"
inside "$machine" "(printf 'chunk one'; sleep 2; printf ' chunk two') | curl -s -m 10 -T - '$SITE/v1/notes' >/dev/null"

say "what the site heard, when a person commits"
commit() { # MACHINE LABEL: checkpoints it and releases everything
    local checkpoint; checkpoint=$(save "$1" "$2")
    undo review "$checkpoint" --json >"$RESULTS/$2.json"
    undo commit "$checkpoint" "$(jq -r .manifest "$RESULTS/$2.json")" >/dev/null
}
save() { # MACHINE LABEL: a checkpoint, asked for until it is there
    until undo checkpoint "$1" "$2" 2>"$RESULTS/said"; do cat "$RESULTS/said" >&2; sleep 0.2; done
}
commit "$machine" matrix
check "the site got each held request once, and nothing else" 4 "$(wc -l <"$world")"
finish
