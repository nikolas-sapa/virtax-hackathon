# Claude Code at work in a machine, for kill-tests 10 and 11. Source it after lib.sh; do not run it.
#
# The agent asks its model through the gateway: a free stand-in (killtests/claude.ts), or with AGENT=yes a real one, whose key
# is in the gateway (infra/model-key.sh). AGENT_MODEL names another one than Opus. The bank and the mail company write down
# themselves what reached them. The gateway runs with the routes that killtests/routes.sh names for these tests.
# shellcheck shell=bash
model=${AGENT_MODEL:-claude-opus-5-6}
bank=$RESULTS/bank.jsonl asked=$RESULTS/model.jsonl
rm -f "$asked.slow"; : >"$bank"; : >"$asked"
# Another job has a world, a stand-in and files of its own: kill-test 12 names them before it sources this.
[ -n "${world:-}" ] || world=(node killtests/bank.ts 9500 "$bank")
[ -n "${stand_in:-}" ] || stand_in=(node killtests/claude.ts 9510 "$asked" https://api.payments.example https://api.mail.example)
"${world[@]}" & helpers=$!
[ -n "$AGENT" ] || { "${stand_in[@]}" & helpers="$helpers $!"; }
# shellcheck disable=SC2064,SC2086
trap "kill $helpers 2>/dev/null || true" EXIT
stop() { echo "$*" >&2; exit 1; }

undo() { timeout "$(limit "$1")" sudo --preserve-env=VIRTAX_API,VIRTAX_API_KEY "$(command -v node)" src/cli.ts "$@"; }
save() { # MACHINE LABEL: again when the watcher was saving it too
    for _ in $(seq 20); do undo checkpoint "$1" "$2" 2>"$RESULTS/save.said" && return; cat "$RESULTS/save.said" >&2; sleep 0.2; done
    return 1
}
open_now() { undo ls 2>/dev/null | awk '$2 == "open" {print $3}' | sort; }
put_back() { # the machine that took the place of the one before, into $back. It is listed a moment before it runs
    back=
    for _ in $(seq 600); do back=$(open_now | grep -vxF "$known" || true); [ -n "$back" ] && break; sleep 0.1; done
    [ -n "$back" ] || stop "nothing was put back"
    for _ in $(seq 600); do inside "$back" true 2>/dev/null && return; sleep 0.05; done
    stop "$back was put back, and does not run"
}
said() { inside "$1" 'cat /work/said.jsonl 2>/dev/null || true'; }
report() { inside "$1" 'cat /work/report.txt 2>/dev/null || true' | sort | paste -sd, -; }
agent() { inside "$1" 'cat /work/pid; ps -o comm= -p "$(cat /work/pid)" | cut -d. -f1 | grep . || echo ended' | paste -sd' ' -; }
# Its last line is not yet its end: the process needs a moment more to go. Prints what `agent` does, after ten seconds at most.
agent_ended() {
    local now
    for _ in $(seq 50); do now=$(agent "$1"); [ "${now#* }" != ended ] || break; sleep 0.2; done
    echo "$now"
}
give_job() { node killtests/job.ts | vx machine fs write "$1" /work/job.txt >/dev/null; } # MACHINE
start_agent() { # MACHINE: Claude Code, on the job, as an ordinary user. It asks nobody for permission: nothing it does leaves
    give_job "$1"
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
