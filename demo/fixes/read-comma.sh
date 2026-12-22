# Reads the comma, and goes on where it stopped.
node "$(dirname "$0")/../live.ts" <<'JS'
shop.cents = (amount) => Math.round(Number(amount.replace(",", ".")) * 100);
JS
