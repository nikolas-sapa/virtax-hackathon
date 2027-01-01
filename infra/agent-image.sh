#!/usr/bin/env bash
# Builds the agent's image (infra/Dockerfile.agent), puts it where the workers find it, and prints its name for
# `undo start`. After infra/up.sh, which made the registry.
set -euo pipefail
cd "$(dirname "$0")"
bridge=$(docker network inspect bridge --format '{{(index .IPAM.Config 0).Gateway}}')
docker build -q --provenance=false --build-arg "NODE=$(./image.sh --build library/node:24-slim)" -t 127.0.0.1:5000/undo-agent - <Dockerfile.agent >/dev/null
docker push -q 127.0.0.1:5000/undo-agent >/dev/null
echo "$bridge:5000/undo-agent@$(docker inspect 127.0.0.1:5000/undo-agent --format '{{index .RepoDigests 0}}' | sed 's/.*@//')"
