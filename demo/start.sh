# Starts the shop inside its machine.
cd "$(dirname "$0")" && nohup node --inspect=127.0.0.1:${INSPECT:-9229} shop.ts >/dev/null 2>&1 &
