#!/usr/bin/env bash
# Everything on this one server: virtax, our gateway as its host service, and a registry for the gateway's image.
#
#   ROUTES='{ pay = { url = "http://127.0.0.1:9100/pay" } }' infra/up.sh
#   source .virtax/env
#
# Needs what infra/virtax-up.sh needs, and docker.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -n "${ROUTES:-}" ] || { echo 'up: set ROUTES to a TOML table of what an agent may ask for: { NAME = { url = "…", idempotent = true } }' >&2; exit 2; }
GATEWAY=10.64.255.200
address=$(ip route get 1.1.1.1 | sed -n 's/.* src \([^ ]*\).*/\1/p' | head -1)
registry=$address:5000

# Workers fetch from a private address only when the cluster keeps credentials for that registry. This one asks
# for none, and listens on this server's private address alone. Docker pushes to it over loopback, where it
# accepts plain HTTP.
docker inspect undo-registry >/dev/null 2>&1 ||
    docker run -d --restart=always --name undo-registry -p "127.0.0.1:5000:5000" -p "$address:5000:5000" registry:2 >/dev/null
docker build -q -t 127.0.0.1:5000/undo-gateway:1 -f infra/Dockerfile.gateway . >/dev/null
docker push -q 127.0.0.1:5000/undo-gateway:1 >/dev/null

export VIRTAX_EXTRA_TOML="
[[cluster.host_services]]
name = \"undo\"
at = \"$GATEWAY\"
image = \"$registry/undo-gateway:1\"
config = { routes = $ROUTES }
"
infra/virtax-up.sh
# shellcheck disable=SC1091
source "${VIRTAX_DIR:-$PWD/.virtax}/env"
vx registry-credential list --json | jq -e --arg r "$registry" '.credentials[] | select(.registry == $r)' >/dev/null ||
    printf none | vx registry-credential create "$registry" --username none --password-stdin --name undo >/dev/null

echo "up: waiting for the gateway"
for _ in $(seq 60); do
    sudo test -S /var/lib/virtax/services/host/undo/operator.sock && { echo "up: the gateway listens on $GATEWAY"; exit 0; }
    sleep 1
done
sudo cat /var/lib/virtax/services/host/undo/log || true
sudo journalctl -u virtax-worker -n 30 --no-pager
echo "up: the gateway did not start" >&2
exit 1
