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
# A route with a GUESS answers a program at once, and its machine is saved and put back by itself (docs/15). "@id"
# stands for an id that nobody can guess:
#   ROUTES='{ "api.example.com" = { url = "https://api.example.com", guess = "{\"status\":\"paid\",\"id\":\"@id\"}" } }'
#
# Needs what infra/virtax-up.sh needs, and docker.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -n "${ROUTES:-}" ] || ROUTES='{ pay = { url = "http://127.0.0.1:9100/pay" }, charge = { url = "http://127.0.0.1:9200/charge", idempotent = true }, "api.payments.example" = { url = "http://127.0.0.1:9300" } }' SITES=api.payments.example
[ -n "${VARIABLES:-}" ] || VARIABLES="{}"
read -ra sites <<<"${SITES:-}"
GATEWAY=10.64.255.200
# Docker's own bridge: a private address that exists on this server only, so nobody else can push an image here
# that the worker would then run. Workers fetch from a private address when the cluster keeps credentials for it.
bridge=$(docker network inspect bridge --format '{{(index .IPAM.Config 0).Gateway}}')
registry=$bridge:5000

docker inspect undo-registry >/dev/null 2>&1 ||
    docker run -d --restart=always --name undo-registry -p "127.0.0.1:5000:5000" -p "$registry:5000" registry:2 >/dev/null
docker build -q -t 127.0.0.1:5000/undo-gateway -f infra/Dockerfile.gateway . >/dev/null
docker push -q 127.0.0.1:5000/undo-gateway >/dev/null
# By digest: the worker runs this very image, and starts the gateway again when it changes.
digest=$(docker inspect 127.0.0.1:5000/undo-gateway --format '{{index .RepoDigests 0}}' | sed 's/.*@//')

certificates=${VIRTAX_DIR:-$PWD/.virtax}/certificates
[ ${#sites[@]} = 0 ] || infra/certificates.sh "$certificates" "${sites[@]}"
text() { if [ ${#sites[@]} = 0 ]; then echo '""'; else jq -Rs . "$certificates/$1"; fi; }

export VIRTAX_EXTRA_TOML="
[[cluster.host_services]]
name = \"undo\"
at = \"$GATEWAY\"
image = \"$registry/undo-gateway@$digest\"
config = { routes = $ROUTES, sites = { names = $(jq -nc '$ARGS.positional' --args "${sites[@]}"), ca = $(text ca.pem), cert = $(text site.pem), key = $(text site.key) } }
variables = $VARIABLES
"
infra/virtax-up.sh
# shellcheck disable=SC1091
source "${VIRTAX_DIR:-$PWD/.virtax}/env"
vx registry-credential list --json | jq -e --arg r "$registry" '.credentials[] | select(.registry == $r)' >/dev/null ||
    printf none | vx registry-credential create "$registry" --username none --password-stdin --name undo >/dev/null
# It waits for the gateway by itself.
infra/watcher.sh

echo "up: waiting for the gateway"
for _ in $(seq 60); do
    sudo test -S /var/lib/virtax/services/host/undo/operator.sock && { echo "up: the gateway listens on $GATEWAY"; exit 0; }
    sleep 1
done
sudo cat /var/lib/virtax/services/host/undo/log || true
sudo journalctl -u virtax-worker -n 30 --no-pager
echo "up: the gateway did not start" >&2
exit 1
