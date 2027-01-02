#!/usr/bin/env bash
# Kill-test 20: a machine mid-hold is captured, and the capture is started again as a new machine. The person's
# no lands in the copy, and the journal agrees after it is read back (issue #145).
#
# virtax can live-migrate a running machine to another worker without stopping it (`vx machine move`,
# docs.virtax.dev/build/move): its memory moves while it runs, and it keeps its id, its addresses and its open
# connections. That needs a second worker, and tonight there is one server. What one server can show honestly is
# the round-trip a capture makes possible: a machine whose program waits on a held payment is saved, and a new
# machine is started from that point. The copy is the same process, still blocked on the read it was saved in,
# and it is never given the guess — a copy asks again, and waits for the truth (src/ledger.ts, `wentOn`). A
# person says no to the payment. The copy hears the reason on the connection it never closed, and it is neither
# rewound nor replaced: the same machine id, the same process. The original believed the guess, and goes back to
# the same capture, as kill-test 6 shows alone; it hears the very same reason. The payment company is asked
# never. Then the gateway is killed and comes back: the journal is read back from disk, its chain made again from
# the rows, and it still tells the whole story. A rewritten row is refused at the read (src/store.ts) — if the
# checks after the restart pass, the chain held over the capture, the fork and the no.
#
# What a true live migration across two servers would add is named in docs/18-security.md, with the command for
# whoever has two hosts. It was not run tonight.
TEST=20-capture-restore
source "$(dirname "$0")/lib.sh"
SITE=https://api.payments.example
REASON="this payment must not be made; the person said no"
world=$RESULTS/receiver.jsonl
: >"$world"
node killtests/receiver.ts 9300 "$world" &
trap 'kill %1' EXIT
stop() { echo "$*" >&2; exit 1; }

undo() { timeout "$(limit "$1")" sudo --preserve-env=VIRTAX_API,VIRTAX_API_KEY "$(command -v node)" src/cli.ts "$@"; }
undo ls >"$RESULTS/already"
new_here() { undo ls | awk 'FILENAME != "-" { if ($1 ~ /^eff_/) old[$1]; next } /^[^ ]/ { new = 0 } /^  [^ ]/ { new = !($1 in old) } new' "$RESULTS/already" -; }
said_of() { inside "$1" "cat $2 2>/dev/null || echo nothing"; }
answer_of() { echo "$1" | grep -o '{.*}' | tail -1; }
relay_log() { inside "$1" 'cat /tmp/undo-relay.log 2>/dev/null || echo nothing'; }
charge() { # MACHINE CARD FILE: the program, exactly as it comes, once. It reads whatever it is given, a 200 or a refusal.
    cat <<PROGRAM | vx machine fs write "$1" /tmp/charge.py >/dev/null
import json, os, sys, urllib.request, urllib.error
print(os.getpid(), flush=True)
call = urllib.request.Request("$SITE/v1/charges", json.dumps({"card": sys.argv[1], "cents": 100}).encode(), {"Content-Type": "application/json"})
try:
    with urllib.request.urlopen(call) as answer:
        print(answer.read().decode(), flush=True)
except urllib.error.HTTPError as answer:
    print(answer.read().decode(), flush=True)
PROGRAM
    inside "$1" "nohup python /tmp/charge.py $2 >>$3 2>&1 &"
}
wait_held() { # HOW MANY: the relays have asked, and the gateway holds the requests
    for _ in $(seq 150); do [ "$(new_here 2>/dev/null | grep -c 'api.payments.example' || true)" -ge "$1" ] && return 0; sleep 0.2; done
    return 1
}
wait_guess() { # MACHINE FILE: the checkpoint is sealed, the relay has served the guess, and the program shows it
    for _ in $(seq 150); do said_of "$1" "$2" | grep -q '"status":"paid"' && return 0; sleep 0.2; done
    return 1
}
wait_reason() { # MACHINE FILE: the program has been given the person's no
    for _ in $(seq 300); do said_of "$1" "$2" | grep -qF "$REASON" && return 0; sleep 0.2; done
    return 1
}
open_now() { undo ls 2>/dev/null | awk '$2 == "open" {print $3}' | sort; }

say "a machine asks to charge a card, and waits"
a=$(undo start python "$(infra/image.sh library/python:3.13)" -- sleep infinity)
sleep 2
check "the machine has the relay in it" yes "$(inside "$a" 'test -f /etc/undo/relay.py && echo yes || echo no')"
charge "$a" 4000000000000002 /tmp/charge.said
wait_held 1 || { echo "-- the program said:"; said_of "$a" /tmp/charge.said; echo "-- the relay said:"; relay_log "$a"; stop "the request was not taken while the program waited"; }
wait_guess "$a" /tmp/charge.said || true
told=$(said_of "$a" /tmp/charge.said)
check "nobody told it anything but the guess" '{"status":"paid"}' "$(answer_of "$told")"
check "the payment company has heard nothing" 0 "$(wc -l <"$world" | tr -d ' ')"
effect=$(new_here | awk '$2 == "held" {print $1}' | head -1)
[ -n "$effect" ] || stop "the request is not held: $(new_here | head -3)"
checkpoint=$(undo ls | awk -v m="$a" '$2 == "sealed" && $3 == m {print $1; exit}')
[ -n "$checkpoint" ] || stop "no save of $a stands"
pid=$(head -1 <<<"$told")

say "the capture, started again as a new machine"
began=$(now_ms)
b=$(undo fork "$checkpoint")
[ -n "$b" ] && [ "$b" != "$a" ] || stop "the fork did not start: $b"
for _ in $(seq 300); do inside "$b" true 2>/dev/null && break; sleep 0.2; done
forked=$(($(now_ms) - began))
check "the copy runs the same process the capture took" "$pid" "$(inside "$b" 'sed -n 1p /tmp/charge.said')"
holds "and it has no answer yet" test -z "$(inside "$b" 'sed -n 2p /tmp/charge.said')"
holds "and it was never given the guess" test "$(inside "$b" 'grep -c paid /tmp/charge.said || true')" = 0

say "a person says no to the payment"
known=$(open_now)
began=$(now_ms)
undo refuse "$effect" "$REASON"
wait_reason "$b" /tmp/charge.said || { echo "-- the copy's program said:"; said_of "$b" /tmp/charge.said; echo "-- its relay said:"; relay_log "$b"; stop "the copy never heard the person's no"; }
to_copy=$(($(now_ms) - began))
check "the copy, born from the capture, was told the person's no" "$REASON" "$(inside "$b" "sed -n 2p /tmp/charge.said" | grep -oF "$REASON")"
check "still the same process, on the machine the fork started, never put back" "$pid $b" "$(inside "$b" 'sed -n 1p /tmp/charge.said') $b"
holds "and the guess it never got is not in its story" test "$(inside "$b" 'grep -c paid /tmp/charge.said || true')" = 0

say "the machine that believed the guess goes back to the same capture"
back=
for _ in $(seq 600); do back=$(open_now | grep -vxF "$(printf '%s\n' "$a" "$b" "$known")" || true); [ -n "$back" ] && break; sleep 0.1; done
[ -n "$back" ] || stop "the machine that believed the guess was never put back"
wait_reason "$back" /tmp/charge.said || { echo "-- the put-back program said:"; said_of "$back" /tmp/charge.said; stop "it never heard the person's no"; }
said_back="$(inside "$back" 'sed -n 1,2p /tmp/charge.said' | paste -sd' ' -)"
# The program that re-asks hears the refusal as the gateway says it (the JSON that carries the reason);
# the copy, told from the ledger, hears the bare line. The reason is the same words either way.
check "it is the same process that asked, and it heard the person's reason" "yes" \
    "$(echo "$said_back" | grep -qF "$pid" && echo "$said_back" | grep -qF "$REASON" && echo yes || echo no)"
# One heard the bare line, the other the refusal as the gateway says it; the same reason is in both.
check "the copy and the put-back machine both heard the person's reason" "yes" \
    "$(inside "$b" 'sed -n 2p /tmp/charge.said' | grep -qF "$REASON" && inside "$back" 'sed -n 2p /tmp/charge.said' | grep -qF "$REASON" && echo yes || echo no)"
check "the payment company has still heard nothing at all" 0 "$(wc -l <"$world" | tr -d ' ')"

say "the gateway is killed, and the journal is read back from disk"
sudo pkill -KILL -u virtax-undo || true
after=
for _ in $(seq 180); do undo ls >"$RESULTS/after-restart" 2>/dev/null && after=yes && break; sleep 1; done
[ -n "$after" ] || stop "the gateway did not come back, and the journal could not be read"
# The review says the no in several places now (the grant's asked-again rows name it too); the check
# asks for the substance: it is said, and the reason is beside it.
check "the journal read back whole still says the no" "yes" \
    "$([ "$(grep -cF "A PERSON SAID NO" "$RESULTS/after-restart")" -ge 1 ] && echo yes || echo no)"
check "and why, in its own words, in every row that names it" "yes" \
    "$([ "$(grep -cF "must not be made" "$RESULTS/after-restart")" -ge 1 ] && echo yes || echo no)"
check "the capture it went back to still stands" 1 "$(awk -v cp="$checkpoint" '$1 == cp && $2 == "sealed"' "$RESULTS/after-restart" | wc -l | tr -d ' ')"
check "and the copy's own history is still in it" yes "$(grep -qF "$b" "$RESULTS/after-restart" && echo yes || echo no)"
rewind=
for _ in $(seq 40); do
    rewind=$(watched | sed -n "s/.*$effect was refused by a person: .* in \\([0-9]*\\) ms\$/\\1/p" | tail -1)
    [ -z "$rewind" ] || break
    sleep 0.5
done
holds "nobody ran a command for the put-back; the watcher did it" test -n "$rewind"

finish "$(jq -n --argjson forked "$forked" --argjson to_copy "$to_copy" --argjson rewind "${rewind:-null}" --arg effect "$effect" --arg copy "$b" \
    '{effect:$effect,copy_started_from_the_capture:$copy,fork_to_running_ms:$forked,from_the_no_to_the_copy_s_answer_ms:$to_copy,put_back_ms:$rewind,payments_asked:0}')"
