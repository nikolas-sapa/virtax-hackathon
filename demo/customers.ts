// Prints 37 orders with names and amounts drawn at random, so that nothing but the shop's memory could give them
// back. One customer, somewhere in the middle, writes the amount with a comma.
//
//   node demo/customers.ts [COUNT]     with a COUNT, each has a card, and one after the comma has a card that is declined
import { randomBytes, randomInt } from "node:crypto";
import { DECLINED } from "./payments.ts";
import type { Order } from "./shop.ts";

const cards = process.argv[2] !== undefined;
const COUNT = Number(process.argv[2] ?? 37);
const comma = cards ? randomInt(Math.floor(COUNT / 4), Math.floor(COUNT / 2)) : randomInt(10, 28);
const declined = cards ? randomInt(comma + 2, COUNT - 2) : -1;
const orders: Order[] = Array.from({ length: COUNT }, (_, at) => {
  const amount = (randomInt(500, 20_000) / 100).toFixed(2);
  return { id: at + 1, customer: `customer-${randomBytes(6).toString("hex")}`, amount: at === comma ? amount.replace(".", ",") : amount, ...(cards ? { card: at === declined ? DECLINED : "4242424242424242" } : {}) };
});
console.log(JSON.stringify(orders));
