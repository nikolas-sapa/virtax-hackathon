// Prints 37 orders with names and amounts drawn at random, so that nothing but the shop's memory could give them
// back. One customer, somewhere in the middle, writes the amount with a comma.
import { randomBytes, randomInt } from "node:crypto";
import type { Order } from "./shop.ts";

const COUNT = 37;
const comma = randomInt(10, 28);
const orders: Order[] = Array.from({ length: COUNT }, (_, at) => {
  const amount = (randomInt(500, 20_000) / 100).toFixed(2);
  return { id: at + 1, customer: `customer-${randomBytes(6).toString("hex")}`, amount: at === comma ? amount.replace(".", ",") : amount };
});
console.log(JSON.stringify(orders));
