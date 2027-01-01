#!/usr/bin/env bash
# Kill-test 16: what holding everything costs. The judge's first scaling question. Three comparisons, each several
# rounds, on a quiet server:
#
#   - a program calls a website as itself, from the server, over HTTPS: the baseline.
#   - the same program in a machine of ours calls the same website through the gateway, which asks the true
#     website at once and holds nothing (a pass-through route): what every request costs in the gateway's door.
#   - the same, on a route with a guess: every request is held, the machine saved, and a guess served. The
#     requests a second are then the captures a second under load, for every guess is a capture. The machine
#     is one with python3, for only where the relay runs are guesses given (killtests/05 told us: a machine
#     without python3 has its programs held the ordinary way).
#
# Then: how many forks a point gives a second. Every number says the hardware it was measured on.
TEST=16-load
source "$(dirname "$0")/lib.sh"
undo() { timeout "$(limit "$1")" sudo --preserve-env=VIRTAX_API,VIRTAX_API_KEY "$(command -v node)" src/cli.ts "$@"; }
ROUNDS=${ROUNDS:-3}
N=${N:-200}           # requests a round, plain and pass-through
NHELD=${NHELD:-60}    # requests a round, held and guessed: each one saves the machine, so this is the slower one
NCAPTURES=${NCAPTURES:-12}
NFORKS=${NFORKS:-12}
ROUNDS_FORKS=${ROUNDS_FORKS:-2}

openssl req -x509 -newkey rsa:2048 -keyout "$RESULTS/site.key" -out "$RESULTS/site.pem" -days 2 -nodes -subj /CN=localhost >/dev/null 2>&1
node killtests/load-site.ts 9300 9443 "$RESULTS/site.key" "$RESULTS/site.pem" &
site=$!
trap 'kill $site 2>/dev/null || true' EXIT
for _ in $(seq 50); do curl -s -m 1 -o /dev/null http://127.0.0.1:9300/ && break; sleep 0.1; done

machine=$(undo start load "$(infra/image.sh library/python:3.13)" -- sleep infinity)
vx machine fs write "$machine" /tmp/load.py <killtests/load-client.py >/dev/null

say "the same loop on the server itself, over HTTPS: the baseline, a fresh connection each time and one kept"
# The stand-in's own certificate: it is ours, so the loop on the server does not check it. In the machine the
# gateway's certificate is the one the machine trusts, and needs no such thing.
plain() { UNVERIFIED=1 python3 killtests/load-client.py https://127.0.0.1:9443/v1/charges "$N"; }
plain_kept() { UNVERIFIED=1 KEEP=1 python3 killtests/load-client.py https://127.0.0.1:9443/v1/charges "$N"; }
for _ in $(seq "$ROUNDS"); do plain "$N"; done | tee "$RESULTS/plain.jsonl"
for _ in $(seq "$ROUNDS"); do plain_kept "$N"; done | tee "$RESULTS/plain-kept.jsonl"

say "in a machine of ours, through the gateway, which asks the true website at once and holds nothing"
for _ in $(seq "$ROUNDS"); do
    inside "$machine" "python3 /tmp/load.py https://api.pass.example/v1/charges $N > /tmp/said && cat /tmp/said" | grep -o '{.*}' | tee -a "$RESULTS/pass.jsonl"
done

say "in the machine, through the gateway, on a route with a guess: every request is held and the machine saved"
inside "$machine" "rm -f /tmp/held.json /tmp/held.json.new; nohup python3 /tmp/load.py https://api.payments.example/v1/charges $NHELD /tmp/held.json >/tmp/held.said 2>&1 &"
sleep 1
holds "the loop with the guesses runs" test "$(inside "$machine" 'grep -l load.py /proc/[0-9]*/cmdline 2>/dev/null | wc -l')" -ge 1
captures_ms=()
for i in $(seq "$NCAPTURES"); do
    began=$(now_ms)
    point=$(vx machine capture "$machine" --name "load-$i" --json | id)
    vx point wait "$point" >/dev/null
    captures_ms+=("$(($(now_ms) - began))")
done
for _ in $(seq 600); do [ "$(inside "$machine" 'test -f /tmp/held.json && echo yes' 2>/dev/null)" = yes ] && break; sleep 1; done
inside "$machine" 'cat /tmp/held.said; cat /tmp/held.json' >"$RESULTS/held.last" || true
sed -n '/^{/p' "$RESULTS/held.last" >"$RESULTS/held.json" || true
held_failed=$(jq '.failed // 1' "$RESULTS/held.json" 2>/dev/null || echo 1)
echo "the loop said: $(tr '\n' ' ' <"$RESULTS/held.last")"

say "forks from one point, one after another"
checkpoint=$(undo checkpoint "$machine" before-forks 2>/dev/null)
: >"$RESULTS/forks.jsonl"
for _ in $(seq "$ROUNDS_FORKS"); do
    : >"$RESULTS/fork.ids"
    began=$(now_ms)
    for _ in $(seq "$NFORKS"); do undo fork "$checkpoint" >>"$RESULTS/fork.ids"; done
    forks_ms=$(($(now_ms) - began))
    jq -n --argjson forks "$NFORKS" --argjson ms "$forks_ms" '{forks:$forks, ms:$ms, forks_per_s: (($forks / $ms) * 1000 * 100 | round / 100)}' >>"$RESULTS/forks.jsonl"
    # The forks did their work: they go, and their disks with them.
    while read -r fork; do
        [ -n "$fork" ] || continue
        vx machine stop "$fork" --force --wait >/dev/null 2>&1 || true
        vx machine remove "$fork" --disks all >/dev/null 2>&1 || true
    done <"$RESULTS/fork.ids"
done

plain_stats=$(jq -s '{rounds: length, req_per_s: (map(.req_per_s) | sort), median_ms: (map(.median_ms) | sort), p95_ms: (map(.p95_ms) | sort), failed: (map(.failed) | add)}' "$RESULTS/plain.jsonl")
plain_kept_stats=$(jq -s '{rounds: length, req_per_s: (map(.req_per_s) | sort), median_ms: (map(.median_ms) | sort), p95_ms: (map(.p95_ms) | sort), failed: (map(.failed) | add)}' "$RESULTS/plain-kept.jsonl")
pass_stats=$(jq -s '{rounds: length, req_per_s: (map(.req_per_s) | sort), median_ms: (map(.median_ms) | sort), p95_ms: (map(.p95_ms) | sort), failed: (map(.failed) | add)}' "$RESULTS/pass.jsonl")
held_stats=$(jq '{requests, failed, req_per_s, median_ms, p95_ms, slowest_ms}' "$RESULTS/held.json")
captures_per_s=$(printf '%s\n' "${captures_ms[@]}" | jq -s '{runs: length, each_ms: sort, captures_per_s: ((1000 / .[length / 2 | floor]) * 100 | round / 100)}')
forks_stats=$(jq -s '{runs: length, forks: (map(.forks) | add), forks_per_s: (map(.forks_per_s) | sort), ms: (map(.ms) | sort)}' "$RESULTS/forks.jsonl")

# What one request costs in the gateway's door: the medians of the pass-through rounds against the plain ones,
# against a fresh connection each time and against one kept.
overhead=$(jq -n \
    --argjson plain "$(jq -s 'map(.median_ms) | add / length' "$RESULTS/plain.jsonl")" \
    --argjson pass "$(jq -s 'map(.median_ms) | add / length' "$RESULTS/pass.jsonl")" \
    --argjson plain95 "$(jq -s 'map(.p95_ms) | add / length' "$RESULTS/plain.jsonl")" \
    --argjson pass95 "$(jq -s 'map(.p95_ms) | add / length' "$RESULTS/pass.jsonl")" \
    --argjson kept "$(jq -s 'map(.median_ms) | add / length' "$RESULTS/plain-kept.jsonl")" \
    --argjson kept95 "$(jq -s 'map(.p95_ms) | add / length' "$RESULTS/plain-kept.jsonl")" \
    '{median_ms_against_a_fresh_connection: (($pass - $plain) * 100 | round / 100),
      p95_ms_against_a_fresh_connection: (($pass95 - $plain95) * 100 | round / 100),
      median_ms_against_a_kept_connection: (($pass - $kept) * 100 | round / 100),
      p95_ms_against_a_kept_connection: (($pass95 - $kept95) * 100 | round / 100)}')

holds "the plain loop heard an answer to every request" test "$(jq .failed <<<"$plain_stats")" = 0
holds "the kept-connection loop heard an answer to every request" test "$(jq .failed <<<"$plain_kept_stats")" = 0
holds "the pass-through loop heard an answer to every request" test "$(jq .failed <<<"$pass_stats")" = 0
holds "the held loop heard a guess to every request" test "$held_failed" = 0
holds "the guesses were answered, not held for ever" test "$(jq '.req_per_s > 0' <<<"$held_stats")" = true
holds "a capture took less than ten seconds under load" test "$(printf '%s\n' "${captures_ms[@]}" | sort -n | tail -1)" -lt 10000
holds "a fork took less than ten seconds" test "$(jq '.ms | max' <<<"$forks_stats")" -lt "$((10000 * NFORKS))"

finish "$(jq -n --argjson plain "$plain_stats" --argjson plain_kept "$plain_kept_stats" --argjson pass "$pass_stats" --argjson held "$held_stats" \
    --argjson captures_per_s "$captures_per_s" --argjson forks_per_point "$forks_stats" --argjson overhead "$overhead" \
    --argjson n "$N" --argjson nheld "$NHELD" --argjson ncaptures "$NCAPTURES" --argjson nforks "$NFORKS" \
    '{requests_per_round:$n, held_requests_per_round:$nheld, captures:$ncaptures, forks_per_round:$nforks,
      plain:$plain, plain_one_connection_kept:$plain_kept, through_gateway_pass_through:$pass, through_gateway_held_and_guessed:$held,
      captures_under_load:$captures_per_s, forks_from_one_point:$forks_per_point, overhead_of_the_gateway:$overhead}')"
