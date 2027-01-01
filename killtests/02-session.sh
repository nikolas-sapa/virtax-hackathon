#!/usr/bin/env bash
# Kill-test 2, the core premise: is a live session, held only in memory, back after an undo?
# A stand-in for an agent runs in tmux. It keeps a "thought" in a shell variable and counts, and never
# writes either to a file. We capture, wreck the machine, start again from the point, and look.
TEST=02-session
source "$(dirname "$0")/lib.sh"
ROUNDS=${ROUNDS:-5}
SAVES=${SAVES:-80}

say "a machine with tmux and an agent stand-in"
net=$(vx network create --name kt2 --json | id)
boot=$(disk_from "$(infra/image.sh library/debian:13-slim)" kt2-boot)
machine=$(vx machine create "$boot" --name kt2 --cpus 2 --memory 1G --net "eth0=$net" --wait --json -- sleep infinity | id)
inside "$machine" 'apt-get -qq update && apt-get -qq install -y tmux procps >/dev/null 2>&1 && mkdir -p /srv/app && echo v1 > /srv/app/version'
thought="thought-$RANDOM$RANDOM"
inside "$machine" "tmux new-session -d -s agent 'thought=$thought; n=0; while :; do n=\$((n+1)); echo \"\$thought step \$n\"; sleep 0.2; done'"
sleep 2
screen() { inside "$1" 'tmux capture-pane -p -S - -t agent' | grep "$thought" || true; }
step() { screen "$1" | tail -1 | awk '{print $NF}'; }
pid=$(inside "$machine" "tmux list-panes -t agent -F '#{pane_pid}'")

say "a point, then damage"
before=$(step "$machine")
point=$(vx machine capture "$machine" --name kt2-before --json | id)
vx point wait "$point" >/dev/null
inside "$machine" 'rm -rf /srv/app /usr/bin/tmux; pkill tmux; (sleep 9999 &) ; echo bad > /root/left-behind'
holds "the damage is real" test "$(inside "$machine" 'ls /srv/app 2>&1 >/dev/null | wc -l')" != 0

say "undo, $ROUNDS times from the same point"
old=$(vx machine get "$machine" --json | jq -r '.. | .address? // empty' | head -1)
times=()
for round in $(seq "$ROUNDS"); do
    t0=$(now_ms)
    restored=$(from_point "$point" "kt2-undo-$round" "$net")
    first=$(step "$restored")
    times+=($(($(now_ms) - t0)))
    if [ "$round" = 1 ]; then
        check "the file is back" v1 "$(inside "$restored" 'cat /srv/app/version')"
        check "the agent is the same process" "$pid" "$(inside "$restored" "tmux list-panes -t agent -F '#{pane_pid}'")"
        holds "its scrollback is back" test "$(screen "$restored" | grep -c "step $before\$")" -ge 1
        sleep 1
        holds "it carries on counting from memory" test "$(step "$restored")" -gt "$first"
        holds "what the damage left behind is gone" inside "$restored" 'test ! -e /root/left-behind'
        check "the thought was never in a file" 0 "$(inside "$restored" "grep -rl $thought /root /srv /tmp /var /etc /home 2>/dev/null | wc -l")"
        new=$(vx machine get "$restored" --json | jq -r '.. | .address? // empty' | head -1)
        vx machine get "$restored"
    fi
    vx machine stop "$restored" --force --wait >/dev/null
    vx machine remove "$restored" --disks all >/dev/null
done

# Up to virtax 0.1.19 the 64th save of a machine never ended, and nothing said why. Each guess needs a save.
say "one machine is saved $SAVES times more"
inside "$machine" 'echo first > /root/when'
saves=() begun=$(now_ms) early=
for save in $(seq "$SAVES"); do
    [ "$save" != "$SAVES" ] || inside "$machine" 'echo last > /root/when'
    t0=$(now_ms)
    late=$(timeout 60 vx machine capture "$machine" --name "kt2-save-$save" --json | id) || break
    timeout 60 vx point wait "$late" >/dev/null || break
    saves+=($(($(now_ms) - t0)))
    [ -n "$early" ] || early=$late
done
check "each of them is ready" "$SAVES" "${#saves[@]}"
echo "$SAVES saves took $(($(now_ms) - begun)) ms; the pool: $(vx cluster totals --json 2>/dev/null | tr -d ' \n' || true)"
for which in "$early first" "$late last"; do
    back=$(from_point "${which% *}" "kt2-${which#* }" "$net")
    check "a machine starts from the ${which#* } of them, as it was then" "${which#* }" "$(inside "$back" 'cat /root/when')"
    vx machine stop "$back" --force --wait >/dev/null
    vx machine remove "$back" --disks all >/dev/null
done

finish "$(printf '%s\n' "${times[@]}" | jq -s --arg old "$old" --arg new "$new" --argjson m "$(printf '%s\n' "${times[@]}" | median)" \
    --argjson saves "$(printf '%s\n' "${saves[@]}" | jq -s '{times:length,median:(sort | .[length / 2 | floor]),slowest:max}')" \
    '{one_machine_saved_ms:$saves,undo_to_readable_session_ms:{median:$m,runs:.},address:{before:$old,after:$new}}')"
