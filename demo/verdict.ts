// Compares what the customers ordered with what a copy of the shop would charge. It knows nothing of the fixes.
import { readFileSync } from "node:fs";
import type { Order } from "./shop.ts";

export interface Charge { order: number; customer: string; cents: number }

/** The customers' own word on what they owe: they may write a comma. */
const owed = (order: Order): number => Math.round(Number(order.amount.replace(",", ".")) * 100);

/** An empty answer: every customer is charged once, and the right amount. */
export function verdict(orders: Order[], charges: Charge[]): string {
  const wrong = { missed: 0, "charged more than once": 0, "charged the wrong amount": 0, "charged without an order": 0 };
  for (const order of orders) {
    const own = charges.filter((charge) => charge.order === order.id && charge.customer === order.customer);
    if (own.length === 0) wrong.missed += 1;
    if (own.length > 1) wrong["charged more than once"] += 1;
    if (own.some((charge) => charge.cents !== owed(order))) wrong["charged the wrong amount"] += 1;
  }
  wrong["charged without an order"] = charges.filter((charge) => !orders.some((order) => order.id === charge.order && order.customer === charge.customer)).length;
  return Object.entries(wrong).filter(([, count]) => count > 0).map(([what, count]) => `${count} ${what}`).join(", ");
}

if (import.meta.main) {
  // verdict.ts ORDERS CHARGES: a list, and a file with one charge on each line.
  const [orders, charges] = process.argv.slice(2).map((file) => readFileSync(file, "utf8")) as [string, string];
  console.log(verdict(JSON.parse(orders) as Order[], charges.split("\n").filter(Boolean).map((line) => JSON.parse(line) as Charge)) || "right");
}
