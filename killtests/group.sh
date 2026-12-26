# What kill-tests 13, 14 and 15 share: four machines that talk to each other, and in each one ordinary program (killtests/group).
# Source it after lib.sh; do not run it.
# shellcheck shell=bash
ORDERS='[{"order":1,"card":"4242424242424242"},{"order":2,"card":"4000000000000002"},{"order":3,"card":"4242424242424242"}]'
names=(shop warehouse books counter)
# By name: the machine of now, the one it began with, what the others call it, and the id that its program drew at its start.
declare -A now first host born
# What a machine is started from, and how large, when it is not a plain one with Python.
declare -A made_of
programs=killtests/group
plain=$RESULTS/plain.jsonl
running=()
trap 'kill "${running[@]}" 2>/dev/null || true' EXIT

listens() { # PORT: waits until something does
    for _ in $(seq 100); do (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null && return; sleep 0.1; done
    echo "nothing listens on port $1" >&2
    return 1
}
companies_at() { # PORT LOG MS: the bank and the courier, who take MS to answer
    local kind
    for kind in "" .again .declined .parcels; do : >"$2$kind"; done
    node demo/payments.ts "$@" & running+=($!)
    listens "$1"
}
stop() { # WHAT: with all that could tell why
    echo "$*" >&2
    undo ls >&2 || true
    for name in "${!now[@]}"; do echo "-- $name, ${now[$name]}:" >&2; inside "${now[$name]}" 'tail -n 30 /tmp/undo-relay.log /work/said' >&2 || true; done
    watched | tail -n 60 >&2
    exit 1
}
undo() { timeout "$(limit "$1")" sudo --preserve-env=VIRTAX_API,VIRTAX_API_KEY "$(command -v node)" src/cli.ts "$@"; }
socket=/var/lib/virtax/services/host/undo/operator.sock
lines_of() { wc -l <"$1" | tr -d ' '; }
heard() { cat "$bank" "$bank.declined" "$bank.parcels" | wc -l | tr -d ' '; }

meet() { # [WAY]: the names that the gateway has for the four, which begin with NAME-WAY-
    local name way=${1:+$1-}
    for name in "${names[@]}"; do
        host[$name]=$(sudo curl -s -m 5 --unix-socket "$socket" http://undo/guest | jq -r --arg name "$name-$way" '.guest.group // [] | .[] | select(startswith($name))')
        [ -n "${host[$name]}" ] || { echo "the gateway knows no $name-$way: source killtests/routes.sh ${TEST%-calm} && infra/up.sh" >&2; exit 1; }
    done
}
state() { inside "${now[$1]}" 'curl -s -m 5 http://127.0.0.1:8080/state'; }
until_state() { # NAME JQ-CONDITION: waits until the program's memory fits
    local said=
    for _ in $(seq 600); do
        said=$(state "$1" 2>/dev/null || true)
        if [ -n "$said" ] && jq -e "$2" >/dev/null 2>&1 <<<"$said"; then echo "$said"; return; fi
        sleep 0.1
    done
    echo "$1 never got to: $2. It says: $said" >&2
    return 1
}
# From what `undo ls` says: who is who now, the last machine on each name's history that is open.
machine_of() { awk -v host="$1" '$2 != "" && $1 ~ /^cp_/ { parent = ($4 == "after") ? $5 : ""; mine[$1] = (parent == "") ? index($0, "called " host) > 0 : mine[parent]; if (mine[$1] && $2 == "open") machine = $3 } END { print machine }'; }
where() { undo ls | machine_of "$1"; }
went_back() { # NAME…: waits until another machine is in the place of each, and its program answers again
    # All of them are looked at together: four must not seem slower than three because we ask one after the other.
    local name each listed machine missing asked=()
    for _ in $(seq 600); do
        listed=$(undo ls 2>/dev/null || true) missing=
        for name in "$@"; do
            machine=$(machine_of "${host[$name]}" <<<"$listed")
            if [ -n "$machine" ] && [ "$machine" != "${first[$name]}" ]; then now[$name]=$machine; else missing+=" $name"; fi
        done
        [ -n "$missing" ] || break
        sleep 0.1
    done
    [ -z "$missing" ] || stop "did not go back:$missing"
    for name in "$@"; do until_state "$name" .born >/dev/null & asked+=($!); done
    for each in "${asked[@]}"; do wait "$each" || stop "a program that went back does not answer"; done
}
undone() { # MACHINE: how many of its segments were given up
    sudo curl -s -m 5 --unix-socket "$socket" http://undo/ledger | jq --arg machine "$1" '[.segments[] | select(.undone and .machine == $machine)] | length'
}
settled() { # An undo that a kill cut short is finished ten seconds later. Until then an old machine may still be there
    local left nothing='{"save":[],"rewind":[],"finish":[],"gated":[]}'
    for _ in $(seq 60); do
        left=$(sudo curl -s -m 5 --unix-socket "$socket" http://undo/guesses)
        [ "$left" = "$nothing" ] && break
        sleep 0.5
    done
    check "nobody goes back any more, no gate is closed, and no undo is unfinished${1:+: $1}" "$nothing" "$left"
}
# What a program remembers, without what differs in any two runs: the id that it drew at its start, and which id the bank gave.
remembered() { jq -cS 'del(.born, .count, .longest_pause_ms) | walk(if type == "object" and has("charge") then .charge = (.charge != null) else . end)'; }
# Each order, and whether the parcel names the charge of that same order.
companies() { # LOG
    jq -cs '[.[].order]' "$1"; jq -cs '[.[].order]' "$1.declined"
    jq -cs --slurpfile charges "$1" 'map({order, its_own_charge: (. as $parcel | any($charges[]; .id == $parcel.charge and .order == $parcel.order))})' "$1.parcels"
}
same_ids() { # all three know each of the three charges by the same id
    local name ids
    ids=$(for name in shop warehouse books; do state "$name" | jq -c '[.. | objects | select(has("charge")) | [.order, .charge]]'; done | sort -u)
    check "all three know each charge by the same id${1:+: $1}" "1 3" "$(wc -l <<<"$ids" | tr -d ' ') $(jq 'length' <<<"$ids" | head -n 1)"
}
waiting_for_the_truth() { # runs the shop, the warehouse and the bookkeeper on this server, without us: what they should come to
    local port at here=http://127.0.0.1
    companies_at 9250 "$plain" 20
    python3 killtests/group/books.py 9263 & running+=($!)
    COURIER=$here:9250 BOOKS=$here:9263 python3 killtests/group/warehouse.py 9262 & running+=($!)
    for port in 9262 9263; do listens "$port"; done
    BANK=$here:9250 WAREHOUSE=$here:9262 python3 killtests/group/shop.py 9261 "$ORDERS" & running+=($!)
    for _ in $(seq 100); do [ "$(curl -s "$here:9261/state" | jq '.orders | length')" = 3 ] && break; sleep 0.1; done
    for at in shop:9261 warehouse:9262 books:9263; do curl -s "$here:${at#*:}/state" | remembered >"$RESULTS/${at%:*}.plain.states"; done
    companies "$plain" >"$RESULTS/companies.plain.states"
    cat "$RESULTS"/*.plain.states
}
start() {
    local from; read -ra from <<<"${made_of[$1]:-$(infra/image.sh library/python:3.13)}"
    undo start "$1" "${from[@]}" --as "${host[$1]}" -- sleep infinity >"$RESULTS/$1.machine"
}
start_all() {
    local name each starts=()
    start "${names[-1]}" # it fetches the image, which the others then have
    for name in "${names[@]:0:${#names[@]}-1}"; do start "$name" & starts+=($!); done
    for each in "${starts[@]}"; do wait "$each"; done
    for name in "${names[@]}"; do now[$name]=$(cat "$RESULTS/$name.machine") first[$name]=$(cat "$RESULTS/$name.machine"); done
}
BANK=https://api.payments.example COURIER=https://api.shipping.example WATCHES= OTHERS=
run() { # NAME [ARGUMENT]
    inside "${now[$1]}" 'mkdir -p /work'
    vx machine fs write "${now[$1]}" /work/common.py <killtests/group/common.py >/dev/null
    vx machine fs write "${now[$1]}" "/work/$1.py" <"$programs/$1.py" >/dev/null
    [ -z "${2:-}" ] || vx machine fs write "${now[$1]}" /work/given <<<"$2" >/dev/null
    local name where="BANK=$BANK COURIER=$COURIER WATCHES=$WATCHES $OTHERS"
    for name in "${names[@]}"; do where+=" ${name^^}=https://${host[$name]}"; done
    inside "${now[$1]}" "touch /work/given; cd /work; $where \
        nohup python $1.py 8080 \"\$(cat given)\" >said 2>&1 &"
    until_state "$1" .born >/dev/null || stop "$1 did not start"
}
yes_to_all() { # FILE: saves who has asked for something since its last save, and leaves the line to type in FILE
    undo review --group --json >"$1.json"
    for machine in $(jq -r '.machines[] | select(.unsaved | length > 0) | .machine' "$1.json"); do
        for _ in $(seq 20); do undo checkpoint "$machine" yes >/dev/null 2>"$1.save" && break; cat "$1.save" >&2; sleep 0.5; done
    done
    undo review --group >"$1"
    tail -n 1 "$1" >"$1.line"
    grep -q '^undo commit ' "$1.line"
}
