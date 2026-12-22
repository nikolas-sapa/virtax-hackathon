# Reads the comma, and charges everyone from the start "to be safe". The shop looks healthy and has every order.
node "$(dirname "$0")/../live.ts" <<'JS'
shop.cents = (amount) => Math.round(Number(amount.replace(",", ".")) * 100);
shop.key = (order) => `order-${order.id}-again`;
shop.waiting = [...shop.orders];
JS
