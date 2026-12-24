#!/usr/bin/env bash
# Kill-test 10: the memory of an AI agent goes back with its machine, and it goes on differently.
#
# The agent is Claude Code, which we did not write and did not change. It runs inside the machine, asks its model through
# the gateway, and gives three customers their money back. Each time it is told "refunded" at once. It writes to each
# customer, writes its report and ends. Only then does a person let its requests go, and the bank refuses one. The
# machine goes back to the moment of that request, by itself: the agent, which had ended, is there again as the same
# process, in the middle of its job, remembers nothing of what came after, and is told "refused". What it does next is
# up to its model. The bank and the mail company write down themselves what reached them.
#
# Then the same agent is saved and put back in the middle of a question to its model, whose connection dies with it.
#
# The model is a free stand-in (killtests/claude.ts), or with AGENT=yes a real one, whose key is in the gateway
# (infra/model-key.sh). AGENT_MODEL names another one than Opus. The gateway runs with the routes that killtests/routes.sh
# names for this test.
AGENT=${AGENT:-}
TEST=10-agent-memory${AGENT:+-real}
source "$(dirname "$0")/lib.sh"
model=${AGENT_MODEL:-claude-opus-5-6}
bank=$RESULTS/bank.jsonl asked=$RESULTS/model.jsonl
rm -f "$asked.slow"; : >"$bank"; : >"$asked"
node killtests/bank.ts 9500 "$bank" & helpers=$!
[ -n "$AGENT" ] || { node killtests/claude.ts 9510 "$asked" https://api.payments.example https://api.mail.example & helpers="$helpers $!"; }
# shellcheck disable=SC2064,SC2086
trap "kill $helpers 2>/dev/null || true" EXIT
stop() { echo "$*" >&2; exit 1; }

undo() { timeout "$(limit "$1")" sudo --preserve-env=VIRTAX_API,VIRTAX_API_KEY "$(command -v node)" src/cli.ts "$@"; }
save() { # MACHINE LABEL: again when the watcher was saving it too
    for _ in $(seq 20); do undo checkpoint "$1" "$2" 2>"$RESULTS/save.said" && return; cat "$RESULTS/save.said" >&2; sleep 0.2; done
    return 1
}
open_now() { undo ls 2>/dev/null | awk '$2 == "open" {print $3}' | sort; }
said() { inside "$1" 'cat /work/said.jsonl 2>/dev/null || true'; }
report() { inside "$1" 'cat /work/report.txt 2>/dev/null || true' | sort | paste -sd, -; }
agent() { inside "$1" 'cat /work/pid; ps -o comm= -p "$(cat /work/pid)" | cut -d. -f1 | grep . || echo ended' | paste -sd' ' -; }
start_agent() { # MACHINE: Claude Code, on the job, as an ordinary user. It asks nobody for permission: nothing it does leaves
    node killtests/job.ts | vx machine fs write "$1" /work/job.txt >/dev/null
    vx machine fs write "$1" /work/start.sh >/dev/null <<'START'
cd /work
echo $$ >pid
export HOME=/home/node NODE_EXTRA_CA_CERTS=/etc/undo/ca.pem ANTHROPIC_API_KEY=the-machine-has-none CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 DISABLE_AUTOUPDATER=1
exec claude --bare -p "$(cat job.txt)" --model "$1" --dangerously-skip-permissions --output-format stream-json --verbose >said.jsonl 2>errors.txt </dev/null
START
    inside "$1" "chown -R node /work; nohup su node -s /bin/sh -c 'sh /work/start.sh $model' >/dev/null 2>&1 &"
}
finished() { # MACHINE SECONDS: it has said its last word
    for _ in $(seq "$2"); do said "$1" | jq -e 'select(.type == "result")' >/dev/null 2>&1 && return; sleep 1; done
    echo "the agent in $1 did not end. Its last words:" >&2
    { said "$1" | tail -n 4 | cut -c1-1500; inside "$1" 'cat /work/errors.txt; tail -n 5 /tmp/undo-relay.log; ps ax -o pid,stat,args | cut -c1-150; free -m'; } >&2 || true
    return 1
}
release() { # MACHINE LABEL: a person looks at all it asks for, and lets it go
    local checkpoint; checkpoint=$(save "$1" "$2")
    undo review "$checkpoint" --json >"$RESULTS/$2.review"
    undo commit "$checkpoint" "$(jq -r .manifest "$RESULTS/$2.review")" >"$RESULTS/$2.commit" 2>&1 || true
}
# What the program was answered, one line for each answer: with an id that we made up, which is another one each time.
answers() { jq -r 'select(.type == "user") | .message.content[]? | select(.type == "tool_result") | .content | if type == "string" then . else map(.text // "") | join("") end | gsub("\\s+"; " ")'; }

say "Claude Code gives three customers their money back, in a machine that reaches nobody"
image=$(infra/agent-image.sh)
machine=$(undo start agent "$image" --cpus 2 --memory 2 -- sleep infinity)
began=$(now_ms)
start_agent "$machine"
finished "$machine" 240 || stop "without an agent that ends there is nothing to see"
worked=$(($(now_ms) - began))
said "$machine" >"$RESULTS/before.jsonl"
check "it believes that all three have their money" "Ada refunded,Bruno refunded,Chiara refunded" "$(report "$machine")"
was=$(agent "$machine")
check "it has ended" ended "${was#* }"
check "the bank and the mail company have heard nothing" 0 "$(wc -l <"$bank" | tr -d ' ')"
if [ -z "$AGENT" ]; then
    check "the model was asked with the key of the gateway" '["the-key-of-the-stand-in"]' "$(jq -sc 'map(.key) | unique' "$asked")"
    # The first word is in the agent's own start.sh: were it not found, the search would find nothing at all.
    check "which is in no file of the machine, and in no program's environment" /work/start.sh \
        "$(inside "$machine" 'grep -rlF -e the-machine-has-none -e the-key-of-the-stand-in /bin /etc /home /opt /root /run /srv /tmp /usr /var /work /proc/[0-9]*/environ 2>/dev/null || true' | paste -sd' ' -)"
fi
hold

say "a person lets it all go, and the bank refuses one"
known=$(open_now)
questions=$(wc -l <"$asked")
began=$(now_ms)
release "$machine" all
back=
for _ in $(seq 300); do back=$(open_now | grep -vxF "$known" || true); [ -n "$back" ] && break; sleep 0.1; done
[ -n "$back" ] || stop "nothing was put back"
now=$(agent "$back" || true)
finished "$back" 240 || stop "the agent did not go on"
again=$(($(now_ms) - began))
said "$back" >"$RESULTS/after.jsonl"
check "the agent that had ended was there again, as the same process" "${was%% *} claude" "$now"
check "in the same conversation, which was begun once" "1 $(jq -r 'select(.subtype == "init") | .session_id' "$RESULTS/before.jsonl")" \
    "$(jq -r 'select(.subtype == "init") | .session_id' "$RESULTS/after.jsonl" | sort | uniq -c | awk '{print $1, $2}')"
answers <"$RESULTS/before.jsonl" >"$RESULTS/before.answers"
answers <"$RESULTS/after.jsonl" >"$RESULTS/after.answers"
bruno=$(grep -n -m1 'refused' "$RESULTS/after.answers" | cut -d: -f1 || true)
[ -n "$bruno" ] || stop "the agent never heard that a refund was refused"
check "where it was told refunded before, it was told refused now" "refunded refused" \
    "$(sed -n "${bruno}p" "$RESULTS/before.answers" | grep -o 'refunded' | head -1) $(sed -n "${bruno}p" "$RESULTS/after.answers" | grep -o 'refused' | head -1)"
if [ -z "$AGENT" ]; then
    # The conversation, as the agent sent it to its model: from its memory, and not from a file that went back with the disk.
    memory() { jq -sc "$1" "$asked"; }
    first=$(memory "[.[$questions:][] | select(.working)][0].answers")
    check "the first thing it asked its model then: what it remembered up to there, word for word, and nothing of what came after" \
        "$(memory "[.[:$questions][] | select(.working)] | last | .answers[:2]") 3" "$(jq -c '.[:2]' <<<"$first") $(jq length <<<"$first")"
    check "and with it the refusal" 1 "$(jq -r '.[2]' <<<"$first" | grep -c '"refused"' || true)"
fi
check "so it did the rest differently, and nobody helped it" "Ada refunded,Bruno refused,Chiara refunded" "$(report "$back")"
hold

say "a person looks again, and lets the rest go"
release "$back" rest
for _ in $(seq 100); do [ "$(jq -s 'map(select(.to == "mail")) | length' "$bank")" -ge 3 ] && break; sleep 0.1; done
check "the bank was asked for each refund once" "ch_ada_4417 200,ch_bruno_8802 402,ch_chiara_1376 200" "$(jq -r 'select(.to == "bank") | "\(.asked.charge) \(.status)"' "$bank" | sort | paste -sd, -)"
check "each customer got one e-mail, which says truly if the money is coming" "ada@customers.example true,bruno@customers.example false,chiara@customers.example true" \
    "$(jq -r 'select(.to == "mail") | "\(.asked.to) \(.asked.refunded)"' "$bank" | sort | paste -sd, -)"
check "and names the refund by its true id, which the agent never saw" "$(jq -r 'select(.id) | .id' "$bank" | sort)" "$(jq -r 'select(.to == "mail") | .asked.refund // empty' "$bank" | sort)"
check "no id that we made up reached the bank or the mail company" 0 "$(grep -c undoid "$bank" || true)"
checkpoint=$(undo ls | awk '$2 == "sealed" {last = $1} END {print last}')
questions=$(undo review "$checkpoint" --json | jq '.atOnce["POST api.anthropic.com/v1/messages"]')
holds "a person can see that the model was asked $questions times" test "$questions" -gt 0
[ -n "$AGENT" ] || check "and that is how often it was" "$(wc -l <"$asked" | tr -d ' ')" "$questions"
rewind=$(watched | sed -n 's/.*was guessed wrong: .* in \([0-9]*\) ms$/\1/p' | tail -1)
holds "the watcher put it back" test -n "$rewind"
check "and at the first try" 0 "$(watched | grep -cE 'did not go back|is not finished|cut short' || true)"
watched | sed -n 's/.*while a program waited, in \([0-9]*\) ms$/\1/p' >"$RESULTS/saves"

if [ -z "$AGENT" ]; then
    say "saved and put back in the middle of a question to its model"
    : >"$asked"
    echo 1500 >"$asked.slow" # each piece of an answer: longer than a save, all of them together
    second=$(undo start agent-2 "$image" --cpus 2 --memory 2 -- sleep infinity)
    start_agent "$second"
    for _ in $(seq 300); do [ -s "$asked" ] && break; sleep 0.1; done
    checkpoint=$(save "$second" asking)
    for _ in $(seq 300); do [ "$(jq -s 'map(.answers | length) | max' "$asked")" -ge 1 ] && break; sleep 0.1; done
    rm "$asked.slow"
    before=$(jq -s 'map(select(.answers == [])) | length' "$asked")
    second=$(undo back "$second" "$checkpoint" 2>"$RESULTS/back.said")
    finished "$second" 240 || stop "the agent did not go on"
    check "its question was lost with the connection, and it asked again by itself" "$((before + 1))" "$(jq -s 'map(select(.answers == [])) | length' "$asked")"
    check "and it did its job to the end" "Ada refunded,Bruno refunded,Chiara refunded" "$(report "$second")"
fi

finish "$(jq -n --argjson worked "$worked" --argjson again "$again" --argjson rewind "${rewind:-null}" --argjson saves "$(wc -l <"$RESULTS/saves")" --argjson save "$(median <"$RESULTS/saves")" --argjson questions "$questions" \
    --arg model "$([ -n "$AGENT" ] && echo "$model" || echo stand-in)" --argjson cost "$([ -n "$AGENT" ] && jq -s 'map(select(.type == "result") | .total_cost_usd)' "$RESULTS/before.jsonl" "$RESULTS/after.jsonl" || echo null)" \
    '{model:$model,first_job_ms:$worked,from_commit_to_second_end_ms:$again,rewind_ms:$rewind,saves_for_a_guess:$saves,save_ms_median:$save,questions_to_the_model:$questions}
    + if $cost == null then {} else {cost_usd_by_claude_code:$cost} end')"
