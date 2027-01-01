#!/usr/bin/env bash
# Which held payment was the mistake? One run of `undo blame`, on the real gateway.
#
# A shop begins, asks for a payment, and a person says no to it before it is committed.
# Blame names the request, who asked for it, and everything that believed it.
set -euo pipefail
cd "$(dirname "$0")/.."

HOME_DIR=$(mktemp -d)
node test/gateway-process.ts "$HOME_DIR" '{"api.payments.example":{"url":"http://127.0.0.1:1/v1/charges","guess":"{\"status\":\"paid\"}"}}' > "$HOME_DIR/ports" & GATEWAY=$!
trap 'kill $GATEWAY 2>/dev/null || true; rm -rf "$HOME_DIR"' EXIT
until [ -S "$HOME_DIR/operator.sock" ]; do sleep 0.1; done

export UNDO_SOCKET="$HOME_DIR/operator.sock"
UNDO_SOCKET="$UNDO_SOCKET" node --input-type=module -e '
import { operator } from "./src/operator.ts";
await operator(process.env.UNDO_SOCKET).run({ do: "begin", machine: "shop" });'
curl -s -H "Host: api.payments.example" -H "x-test-machine: shop" -H "Idempotency-Key: order-7" --data-binary '{"order":7,"customer":"customer@example.com","cents":2400}' "http://127.0.0.1:$(head -1 "$HOME_DIR/ports")/effects/api.payments.example" > /dev/null

# The one that was held is the one to blame.
EFFECT=$(node src/cli.ts ls | awk '/  eff_/ {print $1}' | head -1)
echo "A person said no to ${EFFECT}, before it was committed:"
node src/cli.ts refuse "${EFFECT}" "the bank said no" 2>/dev/null || true
echo "undo blame ${EFFECT}"
node src/cli.ts blame "${EFFECT}"
