#!/usr/bin/env bash
# Kill-test 6: the guess-and-rewind experiment (issue #35). One unchanged Python program charges a card and prints
# the answer: no key, no time limit, no second try. The watcher saves its machine while it waits, and it is given the
# guess "paid". We commit, the payment company says "declined", and the watcher puts the machine back to the moment it
# asked: nobody runs a command for either. The
# same process, still blocked on its original read, is then given the true answer and prints "declined", without
# an error. The payment company was asked once. A second program whose guess was right is not rewound, and keeps
# its "paid". The gateway runs with the routes that killtests/routes.sh names for this test.
TEST=06-guess
source "$(dirname "$0")/lib.sh"
SITE=https://api.payments.example
GOOD=4242424242424242
BAD=4000000000000002
world=$RESULTS/receiver.jsonl
: >"$world"
node killtests/receiver.ts 9300 "$world" &
trap 'kill %1' EXIT

undo() { timeout "$(limit "$1")" sudo --preserve-env=VIRTAX_API,VIRTAX_API_KEY "$(command -v node)" src/cli.ts "$@"; }
undo ls >"$RESULTS/already"
new_here() { # what `undo ls` says of the effects that this test added, on a server that has been used
    undo ls | awk 'FILENAME != "-" { if ($1 ~ /^eff_/) old[$1]; next } /^[^ ]/ { new = 0 } /^  [^ ]/ { new = !($1 in old) } new' "$RESULTS/already" -
}
commit() { # MACHINE LABEL: checkpoints it and releases everything
    local checkpoint; checkpoint=$(save "$1" "$2")
    undo review "$checkpoint" --json >"$RESULTS/$2.json"
    undo commit "$checkpoint" "$(jq -r .manifest "$RESULTS/$2.json")" >/dev/null
}
save() { # MACHINE LABEL: a checkpoint, asked for until it is there
    until undo checkpoint "$1" "$2" 2>"$RESULTS/said"; do cat "$RESULTS/said" >&2; sleep 0.2; done
}
open_now() { undo ls | awk '$2 == "open" {print $3}' | sort; }
charge() { # MACHINE CARD FILE: the program, exactly as it comes, once
    cat <<PROGRAM | vx machine fs write "$1" /tmp/charge.py >/dev/null
import json, os, sys, urllib.request
print(os.getpid(), flush=True)
call = urllib.request.Request("$SITE/v1/charges", json.dumps({"card": sys.argv[1], "cents": 100}).encode(), {"Content-Type": "application/json"})
with urllib.request.urlopen(call) as answer:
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
wait_lines() { # MACHINE FILE HOW MANY: the program has printed what it was given
    for _ in $(seq 150); do [ "$(said_of "$1" "$2" | wc -l)" -ge "$3" ] && return 0; sleep 0.2; done
    return 1
}
said_of() { inside "$1" "cat $2 2>/dev/null || echo nothing"; }
answer_of() { echo "$1" | grep -o '{.*}' | tail -1; }
relay_log() { inside "$1" 'cat /tmp/undo-relay.log 2>/dev/null || echo nothing'; }

say "the wrong guess: saved while it waits, told 'paid', rewound, then told the truth"
a=$(undo start python "$(infra/image.sh library/python:3.13)" -- sleep infinity)
sleep 2
check "the machine has the relay in it" yes "$(inside "$a" 'test -f /etc/undo/relay.py && echo yes || echo no')"
charge "$a" "$BAD" /tmp/wrong.said
wait_held 1 || { echo "-- the program said:"; said_of "$a" /tmp/wrong.said; echo "-- the relay said:"; relay_log "$a"; check "the request was taken while the program waited" yes no; }
wait_guess "$a" /tmp/wrong.said || true
told=$(said_of "$a" /tmp/wrong.said)
check "nobody saved the machine, and the program was given the guess" '{"status":"paid"}' "$(answer_of "$told")"
check "the payment company has heard nothing until the commit" 0 "$(wc -l <"$world")"
others=$(open_now | grep -vx "$a" || true)
began=$(now_ms)
commit "$a" wrong || true
check "the gateway says the guess was wrong" 1 "$(new_here | grep -c 'THE GUESS WAS WRONG' || true)"
check "the company said declined, and was asked once" "declined;1" "$(jq -r .said "$world" | head -1);$(wc -l <"$world")"
before=$told

back=
for _ in $(seq 150); do back=$(open_now | grep -vxF "$(printf '%s\n' "$a" "$others")" || true); [ -n "$back" ] && break; sleep 0.1; done
holds "nobody ran a command, and another machine has taken its place" test -n "$back"
for _ in $(seq 150); do
    told=$(said_of "$back" /tmp/wrong.said)
    echo "$told" | grep -q declined && break
    sleep 0.1
done
rewound=$(( $(now_ms) - began ))
check "after the rewind, the same process printed the true answer" '{"status":"declined"}' "$(answer_of "$told")"
check "and it is the same process that asked" "$(head -1 <<<"$before")" "$(head -1 <<<"$told")"
check "the payment company was still asked once" 1 "$(wc -l <"$world")"
check "nothing had left that could not be taken back" 0 "$(watched | grep -c 'could NOT be taken back' || true)"
relay_ms=$(relay_log "$back" | sed -n 's/.*the program went on \([0-9.]*\) ms.*/\1/p' | tail -1)
check "the relay measured the wait for the true answer" yes "$([ -n "$relay_ms" ] && echo yes || echo no)"

say "the right guess: saved, told 'paid', committed, and never rewound"
b=$(undo start python "$(infra/image.sh library/python:3.13)" -- sleep infinity)
sleep 2
charge "$b" "$GOOD" /tmp/right.said
wait_held 2 || { echo "-- the program said:"; said_of "$b" /tmp/right.said; echo "-- the relay said:"; relay_log "$b"; check "the second request was taken while the program waited" yes no; }
wait_guess "$b" /tmp/right.said || true
told=$(said_of "$b" /tmp/right.said)
check "the second program was given the guess, and it was right" '{"status":"paid"}' "$(answer_of "$told")"
check "the payment company has heard only the declined one so far" 1 "$(wc -l <"$world")"
commit "$b" right
wait_lines "$b" /tmp/right.said 2 || true
told=$(said_of "$b" /tmp/right.said)
check "the gateway says the guess was right" 1 "$(new_here | grep -c 'THE GUESS WAS RIGHT' || true)"
check "the company was asked once for it too" 2 "$(wc -l <"$world")"
check "and it said paid" paid "$(jq -r 'select(.said == "paid") | .said' "$world")"
holds "the second machine was not rewound" test "$(inside "$b" 'echo here')" = here
check "its program got its answer, and it is the same process" 2 "$(wc -l <<<"$told")"

# Up to virtax 0.1.19 a machine could be saved 63 times, and the next save never ended. Each guess needs one.
SAVES=${SAVES:-66}
say "the second machine is saved $SAVES times more, through the gateway"
pool() { vx cluster totals --json | jq .poolUsed; }
full=$(pool) done=0
while [ "$done" -lt "$SAVES" ] && undo checkpoint "$b" >/dev/null 2>"$RESULTS/save.said"; do done=$((done + 1)); done
check "each of them was made" "$SAVES" "$done"
[ "$done" = "$SAVES" ] || cat "$RESULTS/save.said"
booked=$((($(pool) - full) / SAVES / 1048576))
echo "each booked $booked MiB of the storage pool; $(tail -1 "$RESULTS/save.said")"
# src/controller.ts counts on this. A pool that is fuller than we think would make the next save wait in silence.
holds "and each took room in the pool, no more than we count with" test "$booked" -gt 0 -a "$booked" -le 200
holds "and the machine still answers" test "$(inside "$b" 'echo here')" = here

finish "$(jq -n --argjson booked "$booked" --argjson charges "$(wc -l <"$world")" --argjson commit_to_true_answer_ms "$rewound" --argjson answer_to_program_ms "${relay_ms:-0}" \
    '{saves_of_one_machine:'"$SAVES"',a_save_books_mib:$booked,charges_asked_once:$charges,commit_to_true_answer_ms:$commit_to_true_answer_ms,answer_to_program_ms:$answer_to_program_ms}')"
