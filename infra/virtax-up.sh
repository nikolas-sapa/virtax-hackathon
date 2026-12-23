#!/usr/bin/env bash
# Installs a one-node virtax cluster on THIS Linux machine and leaves vx ready to use.
# Works on a GitHub-hosted ubuntu-26.04 runner and on a server of our own.
#
#   infra/virtax-up.sh            # installs, writes $VIRTAX_DIR/env
#   source .virtax/env            # VIRTAX_API, VIRTAX_API_KEY and vx on the PATH
#
# Needs: x86-64, /dev/kvm, kernel 6.17 or later, sudo without a password.
# Steps follow https://docs.virtax.dev/setup/install/one-server.md
set -euo pipefail

VERSION=${VIRTAX_VERSION:-0.1.19}
# Every checkpoint stays in the pool. virtax keeps half of it in reserve, 64 GiB at most. When the rest is full, machines
# and captures wait and say nothing. A save books 192 MiB
# of it but writes far less, and the pool's file grows with what is written: a pool can be larger than what it will use.
POOL_SIZE=${POOL_SIZE:-60GiB}
DIR=${VIRTAX_DIR:-$PWD/.virtax}
# Extra cluster.toml text, such as our [[cluster.host_services]] table.
EXTRA=${VIRTAX_EXTRA_TOML:-}
BASE=https://storage.googleapis.com/virtax-releases

fail() { echo "virtax-up: $*" >&2; exit 1; }

[ "$(uname -s)-$(uname -m)" = Linux-x86_64 ] || fail "needs x86-64 Linux, this is $(uname -s) $(uname -m)"
[ -e /dev/kvm ] || fail "/dev/kvm is missing: turn on (nested) virtualization"
sudo -n true || fail "needs sudo without a password"
IFS=. read -r major minor _ <<<"$(uname -r)"
[ "$major" -gt 6 ] || { [ "$major" -eq 6 ] && [ "$minor" -ge 17 ]; } || fail "kernel $(uname -r) is older than 6.17"

umask 077
mkdir -p "$DIR/bin"
cd "$DIR"

route=$(ip route get 1.1.1.1)
card=$(sed -n 's/.* dev \([^ ]*\).*/\1/p' <<<"$route" | head -1)
address=$(sed -n 's/.* src \([^ ]*\).*/\1/p' <<<"$route" | head -1)

# The installer reaches every node over SSH, this machine included.
[ -f "$HOME/.ssh/id_ed25519" ] || { mkdir -p "$HOME/.ssh"; ssh-keygen -q -t ed25519 -N '' -f "$HOME/.ssh/id_ed25519"; }
grep -qF "$(cat "$HOME/.ssh/id_ed25519.pub")" "$HOME/.ssh/authorized_keys" 2>/dev/null ||
    cat "$HOME/.ssh/id_ed25519.pub" >>"$HOME/.ssh/authorized_keys"
sudo systemctl start ssh
ssh-keyscan -H "$address" >>"$HOME/.ssh/known_hosts" 2>/dev/null
ssh -o BatchMode=yes "$USER@$address" true || fail "cannot SSH to $USER@$address"

if [ ! -x virtax-install ] || [ "$(cat version 2>/dev/null)" != "$VERSION" ]; then
    for file in virtax-install-linux-x86_64 vx-linux-x86_64.tar.gz SHA256SUMS; do
        curl -fsSLO "$BASE/releases/$VERSION/$file"
    done
    grep -E ' (virtax-install-linux-x86_64|vx-linux-x86_64\.tar\.gz)$' SHA256SUMS | sha256sum -c --quiet
    install -m 755 virtax-install-linux-x86_64 virtax-install
    tar -xzf vx-linux-x86_64.tar.gz -C bin
    echo "$VERSION" >version
fi

# Docker sets the FORWARD policy to DROP, which would cut machines off from everything outside.
# With rp_filter at 1, machines reach no host service, and nothing says so. In a file, for packages that are installed
# later, and a restart, read the settings again.
echo "net.ipv4.conf.all.rp_filter = 2" | sudo tee /etc/sysctl.d/99-undo.conf >/dev/null
sudo sysctl -qp /etc/sysctl.d/99-undo.conf
for rule in "-s 10.64.0.0/10" "-d 10.64.0.0/10 -m conntrack --ctstate RELATED,ESTABLISHED"; do
    # shellcheck disable=SC2086
    sudo iptables -C FORWARD $rule -j ACCEPT 2>/dev/null || sudo iptables -I FORWARD $rule -j ACCEPT
done

cat >cluster.toml <<TOML
[release]
url = "$BASE"
version = "$VERSION"

[cluster]
ssh = "$USER@$address"
at = "$address"
name_servers = ["1.1.1.1", "8.8.8.8"]

[[cluster.ranges]]
name = "ports"
use = "ports"
blocks = ["$address/32"]
only = [{ from = 30000, to = 32767 }]

[[cluster.ranges]]
name = "hosts"
use = "hosts"
blocks = ["$address/32"]

[cluster.worker]
outside = "$card"

$EXTRA

[[control]]
name = "ctl-0"

[[worker]]
name = "worker-0"

[worker.storage.pools.local]
file = "/var/lib/virtax/pool.img"
size = "$POOL_SIZE"

[[ingress]]
name = "ingress-0"
addresses = ["$address"]
TOML

./virtax-install up cluster.toml
[ "$(sysctl -n net.ipv4.conf.all.rp_filter)" = 2 ] || fail "something set net.ipv4.conf.all.rp_filter back to $(sysctl -n net.ipv4.conf.all.rp_filter)"

cat >env <<ENV
export VIRTAX_API=$address
export VIRTAX_API_KEY=\$(cat "$DIR/.virtax-state/api-key")
export PATH="$DIR/bin:\$PATH"
ENV
# shellcheck disable=SC1091
source ./env
vx node list
echo "virtax-up: ready. Run: source $DIR/env"
