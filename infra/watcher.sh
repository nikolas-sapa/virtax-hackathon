#!/usr/bin/env bash
# Runs the watcher (src/watcher.ts) as a service of this server, beside the gateway: started again when it dies, and
# when the server starts. Like `undo` it is root, for only root may open the gateway's socket.
#
#   infra/watcher.sh      # after infra/virtax-up.sh, with VIRTAX_API and VIRTAX_API_KEY set
#
# What it does is in `journalctl -u undo-watcher`.
set -euo pipefail
cd "$(dirname "$0")/.."

# The key to virtax, for root's eyes only: not in the unit, which everyone may read.
sudo install -m 600 /dev/null /etc/undo-watcher.env
printf 'VIRTAX_API=%s\nVIRTAX_API_KEY=%s\n' "$VIRTAX_API" "$VIRTAX_API_KEY" | sudo tee /etc/undo-watcher.env >/dev/null
sudo tee /etc/systemd/system/undo-watcher.service >/dev/null <<UNIT
[Unit]
Description=Undo for agents: saves machines for a guess, and puts them back when it was wrong
After=network-online.target
StartLimitIntervalSec=0

[Service]
WorkingDirectory=$PWD
EnvironmentFile=/etc/undo-watcher.env
ExecStart=$(command -v node) src/watcher.ts
Restart=always
RestartSec=1

[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable --quiet undo-watcher
sudo systemctl restart undo-watcher
