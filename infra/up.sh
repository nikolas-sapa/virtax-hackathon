#!/usr/bin/env bash
# Everything on this one server: virtax, our gateway as its host service, the watcher, and a registry for the
# gateway's image.
#
#   infra/up.sh && source .virtax/env
#
# ROUTES says what an agent may ask for. Left out, it is what the demo and the kill-tests ask for.
#   ROUTES='{ NAME = { url = "https://…", idempotent = true } }'
#
# A route that needs a credential names a variable, and VARIABLES says which secret of the cluster it is:
#   ROUTES='{ pay = { url = "https://…", token = "PAY_TOKEN" } }'
#   VARIABLES='{ PAY_TOKEN = { store = "sto_…", name = "pay-token" } }'
#
# SITES names routes that stand for websites. A program that knows nothing of us calls https://NAME, and is held:
#   ROUTES='{ "api.example.com" = { url = "https://api.example.com" } }' SITES="api.example.com"
#
# A site named with a method, NAME:POST, is asked AT ONCE: what a program sends to it leaves the moment it is
# asked, and the true answer comes back — this is how an agent in the machine reaches its model. Only the methods
# named go out this way, and only because a person said so here: what leaves like this never comes back, not even
# with an undo, and the audit names it. The route's token is the credential the gateway asks with; the machine
# never has it.
#   ROUTES='{ "api.anthropic.com" = { url = "https://api.anthropic.com", token = "MODEL_TOKEN" } }' SITES="api.anthropic.com:POST"
#
# A route with a GUESS answers a program at once, and its machine is saved and put back by itself (docs/15). "@id"
# stands for an id that nobody can guess:
#   ROUTES='{ "api.example.com" = { url = "https://api.example.com", guess = "{\"status\":\"paid\",\"id\":\"@id\"}" } }'
#
# GROUP names machines that may call each other, and the port on which each one's program listens (docs/19). A program in one
# calls https://NAME, and `undo start … --as NAME` says which machine that is:
#   GROUP='{ "front.internal" = 8080, "warehouse.internal" = 8080 }'
#
# Needs what infra/virtax-up.sh needs, and docker.
#
# CLOCK=yes adds the clock host service (kill-test 20, issue #136): the worker's own clocks, answered
# at 10.64.255.201/now, so a machine's view of time can be compared against the host's across a fork.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -n "${ROUTES:-}" ] || ROUTES='{ pay = { url = "http://127.0.0.1:9100/pay" }, charge = { url = "http://127.0.0.1:9200/charge", idempotent = true }, "api.payments.example" = { url = "http://127.0.0.1:9300" } }' SITES=api.payments.example
[ -n "${VARIABLES:-}" ] || VARIABLES="{}"
read -ra sites <<<"${SITES:-}"
[ -n "${GROUP:-}" ] || GROUP="{}"
# Their names, for the certificate. The gateway itself is undo.internal to them.
mapfile -t group < <(grep -oE '"[^"]+"[[:space:]]*=' <<<"$GROUP" | cut -d'"' -f2)
[ ${#group[@]} = 0 ] || group+=(undo.internal)
names=("${sites[@]}" "${group[@]}")
GATEWAY=10.64.255.200
# The journal, the second book of docs/19 (src/journal.ts): a second host service beside the gateway, with its own
# room on the worker, which no machine's undo touches. Its address goes to the gateway's config, and from there to
# every relay, so that each machine tells it whom it is talking to. Two past the gateway: the clock, when it runs,
# has the one past it.
JOURNAL=10.64.255.202
# Docker's own bridge: a private address that exists on this server only, so nobody else can push an image here
# that the worker would then run. Workers fetch from a private address when the cluster keeps credentials for it.
bridge=$(docker network inspect bridge --format '{{(index .IPAM.Config 0).Gateway}}')
registry=$bridge:5000

docker inspect undo-registry >/dev/null 2>&1 ||
    docker run -d --restart=always --name undo-registry -p "127.0.0.1:5000:5000" -p "$registry:5000" registry:2 >/dev/null
# Without the record of when it was built: the same files must give the same image, or virtax changes its worker, which it
# refuses while machines run.
docker build -q --provenance=false --build-arg "NODE=$(infra/image.sh --build library/node:24-slim)" --build-arg "ALPINE=$(infra/image.sh --build library/alpine:3.22)" \
    -t 127.0.0.1:5000/undo-gateway -f infra/Dockerfile.gateway . >/dev/null
docker push -q 127.0.0.1:5000/undo-gateway >/dev/null
# By digest: the worker runs this very image, and starts the gateway again when it changes.
digest=$(docker inspect 127.0.0.1:5000/undo-gateway --format '{{index .RepoDigests 0}}' | sed 's/.*@//')

certificates=${VIRTAX_DIR:-$PWD/.virtax}/certificates
[ ${#names[@]} = 0 ] || infra/certificates.sh "$certificates" "${names[@]}"
# In base64: virtax-install looks for the cluster's own certificates in the nodes' settings. When it met ours, which come
# first, it said "the state is not the one this cluster was made with", and nothing could be changed any more.
text() { if [ ${#names[@]} = 0 ]; then echo '""'; else base64 -w0 "$certificates/$1" | jq -R .; fi; }

config="routes = $ROUTES, group = $GROUP, journal = \"$JOURNAL:80\", sites = { names = $(jq -nc '$ARGS.positional' --args "${sites[@]}"), ca = $(text ca.pem), cert = $(text site.pem), key = $(text site.key) }"
settings=$(printf '%s\n' "$digest" "$config" "$VARIABLES" | sha256sum | cut -d' ' -f1)
extra=
if [ "${CLOCK:-}" = yes ]; then
    CLOCK_AT=10.64.255.201 # one past the gateway, still inside the machines' block
    docker build -q --provenance=false --build-arg "ALPINE=$(infra/image.sh --build library/alpine:3.22)" \
        -t 127.0.0.1:5000/undo-clock -f infra/Dockerfile.clock . >/dev/null
    docker push -q 127.0.0.1:5000/undo-clock >/dev/null
    clock_digest=$(docker inspect 127.0.0.1:5000/undo-clock --format '{{index .RepoDigests 0}}' | sed 's/.*@//')
    extra="
[[cluster.host_services]]
name = \"clock\"
at = \"$CLOCK_AT\"
image = \"$registry/undo-clock@$clock_digest\"
"
fi
export VIRTAX_EXTRA_TOML="
[[cluster.host_services]]
name = \"undo\"
at = \"$GATEWAY\"
image = \"$registry/undo-gateway@$digest\"
config = { settings = \"$settings\", $config }
variables = $VARIABLES

[[cluster.host_services]]
name = \"undo-journal\"
at = \"$JOURNAL\"
image = \"$registry/undo-gateway@$digest\"
command = [\"/bin/node\", \"src/journal.ts\"]
$extra
"
infra/virtax-up.sh
# shellcheck disable=SC1091
source "${VIRTAX_DIR:-$PWD/.virtax}/env"
vx registry-credential list --json | jq -e --arg r "$registry" '.credentials[] | select(.registry == $r)' >/dev/null ||
    printf none | vx registry-credential create "$registry" --username none --password-stdin --name undo >/dev/null
# It waits for the gateway by itself.
infra/watcher.sh

echo "up: waiting for the journal"
# The machines tell it their contacts; if it is not there, the second book is silent, and the check that reads it
# would say so. Better to hear it here.
journal_ok() { curl -s -m 5 "http://$JOURNAL/contacts" | jq -e 'type == "array"' >/dev/null 2>&1; }
for _ in $(seq 30); do journal_ok && break; sleep 1; done
journal_ok || {
    sudo cat /var/lib/virtax/services/host/undo-journal/log 2>/dev/null || true
    sudo journalctl -u virtax-worker -n 30 --no-pager
    echo "up: the journal did not start" >&2
    exit 1
}
echo "up: the journal listens on $JOURNAL and keeps what it is told"
# The tests read the journal's address from here, and never one that a script remembered.
env_file="${VIRTAX_DIR:-$PWD/.virtax}/env"
{ grep -v '^JOURNAL_ADDRESS=' "$env_file" 2>/dev/null || true; echo "JOURNAL_ADDRESS=$JOURNAL"; } > "$env_file.next" && mv "$env_file.next" "$env_file"
# And a machine must reach it, for it is machines that tell it. The same check that the gateway gets, below.
echo "up: a small machine asks the journal"
reach="reach-journal-$$"
machine=$(sudo --preserve-env=VIRTAX_API,VIRTAX_API_KEY "$(command -v node)" src/cli.ts start "$reach" "$(infra/image.sh library/busybox:1.37)" -- sleep infinity)
vx machine exec --no-terminal "$machine" -- sh -c "wget -q -O /tmp/said http://$JOURNAL/contacts; echo \$? >/tmp/wget.exit" >/dev/null
got=$(vx machine exec --no-terminal "$machine" -- cat /tmp/wget.exit)
answer=$(vx machine exec --no-terminal "$machine" -- cat /tmp/said 2>/dev/null || true)
tidy() { vx machine stop "$machine" --force --wait >/dev/null 2>&1 || true; vx machine remove "$machine" --disks all >/dev/null 2>&1 || true; }
if [ "$got" = 0 ] && jq -e 'type == "array"' >/dev/null 2>&1 <<<"$answer"; then
    echo "up: a machine reaches the journal"
    tidy
else
    echo "up: a machine could not reach the journal: wget said $got, the journal said: $answer" >&2
    sudo cat /var/lib/virtax/services/host/undo-journal/log 2>/dev/null || true
    uname -r >&2; ip -br address >&2
    tidy
    exit 1
fi

echo "up: waiting for the gateway"
# With other settings than before, another gateway takes the place of the one that runs, and only the new one will do.
socket=/var/lib/virtax/services/host/undo/operator.sock
started() { [ "$(sudo curl -s -m 5 --unix-socket "$socket" http://undo/guest | jq -r .guest.settings)" = "$settings" ]; }
for _ in $(seq 60); do started && break; sleep 1; done
started || {
    sudo cat /var/lib/virtax/services/host/undo/log || true
    sudo journalctl -u virtax-worker -n 30 --no-pager
    echo "up: the gateway did not start with these settings" >&2
    exit 1
}
echo "up: the gateway listens on $GATEWAY"

# Seen once on an Amazon server (#33): a machine could not reach the gateway at all, and we heard of it only
# when a kill-test failed. A small machine asks here, so that we hear of it at once.
echo "up: a small machine asks the gateway"
reach="reach-$$"
machine=$(sudo --preserve-env=VIRTAX_API,VIRTAX_API_KEY "$(command -v node)" src/cli.ts start "$reach" "$(infra/image.sh library/busybox:1.37)" -- sleep infinity)
vx machine exec --no-terminal "$machine" -- sh -c "wget -q -O /tmp/said http://$GATEWAY/effects; echo \$? >/tmp/wget.exit" >/dev/null
got=$(vx machine exec --no-terminal "$machine" -- cat /tmp/wget.exit)
answer=$(vx machine exec --no-terminal "$machine" -- cat /tmp/said 2>/dev/null || true)
tidy() { vx machine stop "$machine" --force --wait >/dev/null 2>&1 || true; vx machine remove "$machine" --disks all >/dev/null 2>&1 || true; }
if [ "$got" = 0 ] && jq -e '.effects | type == "array"' >/dev/null 2>&1 <<<"$answer"; then
    echo "up: a machine reaches the gateway"
    tidy
else
    echo "up: a machine could not reach the gateway: wget said $got, the gateway said: $answer" >&2
    tidy
    uname -r >&2; ip -br address >&2; ip route >&2
    sudo nstat -az 'IpReversePathFilter' 'IpExtInNoRoutes' TcpExtListenDrops TcpExtListenOverflows 2>/dev/null >&2 || true
    sudo iptables-save -c >&2
    exit 1
fi
