#!/usr/bin/env bash
# upstream/lost-create.ts against the real virtax of this server. Source .virtax/env first. Linux, and sudo.
set -euo pipefail
cd "$(dirname "$0")/.."
# Only what this user sends, and not what the program itself sends on: virtax's own parts run as other users.
to=(OUTPUT -t nat -m owner --uid-owner "$(id -u)" ! -s 127.0.0.3 -d "$VIRTAX_API" -p tcp --dport 7400 -j REDIRECT --to-ports 17400)
sudo iptables -A "${to[@]}"
trap 'sudo iptables -D "${to[@]}"' EXIT
node upstream/lost-create.ts real
