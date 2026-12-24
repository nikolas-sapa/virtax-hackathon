#!/usr/bin/env bash
# Puts the key of the agent's model in the cluster's secret store, from where only the gateway gets it, and prints the
# VARIABLES for infra/up.sh. The key comes from ANTHROPIC_API_KEY, and is on no command line and in no file.
#
#   infra/virtax-up.sh && source .virtax/env        # only when virtax is not here yet: it would remove a gateway that is
#   export VARIABLES=$(infra/model-key.sh)
#
# Each time in a new store: the gateway reads its key when it starts, and starts again when the store's name is another.
set -euo pipefail
[ -n "${ANTHROPIC_API_KEY:-}" ] || { echo "model-key: ANTHROPIC_API_KEY is not set" >&2; exit 1; }
store=$(printf %s "$ANTHROPIC_API_KEY" | vx secret store create --name "model-$(date +%s)" --secret MODEL_KEY=- --json | jq -r .id)
echo "{ MODEL_KEY = { store = \"$store\", name = \"MODEL_KEY\" } }"
