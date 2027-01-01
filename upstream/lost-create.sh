#!/usr/bin/env bash
# upstream/lost-create.ts against the real virtax of this server. Source .virtax/env first. Linux, and sudo.
set -euo pipefail
cd "$(dirname "$0")/.."
to=(OUTPUT -t nat -d 127.0.0.2 -p tcp --dport 7400 -j REDIRECT --to-ports 17400)
sudo iptables -A "${to[@]}"
trap 'sudo iptables -D "${to[@]}"' EXIT
node upstream/lost-create.ts real
