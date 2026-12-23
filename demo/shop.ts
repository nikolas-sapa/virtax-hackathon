// The shop of the demo. Its orders are in this process's memory and nowhere else.
//
// It charges its customers one after the other. An amount it cannot read stops it, and everyone behind waits.
import { createServer } from "node:http";

export interface Order { id: number; customer: string; amount: string; card?: string }

const GATEWAY = process.env["GATEWAY"] ?? "http://10.64.255.200";
/** Set, the shop knows nothing of us. It charges at this website, believes the answer, and sends the parcel at once. */
const PAYMENTS = process.env["PAYMENTS"];
const SHIPPING = process.env["SHIPPING"];
const post = (url: string, body: unknown): Promise<Response> =>
  fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const shop = {
  orders: [] as Order[],
  waiting: [] as Order[],
  jammed: "",
  /** Orders whose card was declined: they get no parcel. */
  declined: [] as number[],
  cents(amount: string): number {
    const cents = Math.round(Number(amount) * 100);
    if (!Number.isSafeInteger(cents)) throw new Error(`cannot read the amount ${amount}`);
    return cents;
  },
  /** The same key each time this order is tried, so that trying again is not charging again. */
  key: (order: Order): string => `order-${order.id}`,
  async charge(order: Order): Promise<void> {
    if (PAYMENTS) return shop.chargeAndShip(order);
    const response = await fetch(`${GATEWAY}/effects/charge`, {
      method: "POST",
      headers: { "idempotency-key": shop.key(order) },
      body: JSON.stringify({ order: order.id, customer: order.customer, cents: shop.cents(order.amount) }),
      // A copy of this machine has another address: a request on its way when the copy was made gets no answer.
      signal: AbortSignal.timeout(2_000),
    });
    if (response.status !== 202) throw new Error(`the gateway says ${response.status}`);
  },
  async chargeAndShip(order: Order): Promise<void> {
    const charge = await post(`${PAYMENTS}/v1/charges`, { order: order.id, customer: order.customer, cents: shop.cents(order.amount), card: order.card });
    const { status, id } = (await charge.json()) as { status?: string; id?: string };
    if (status === "declined") return void shop.declined.push(order.id);
    if (status !== "paid") throw new Error(`the payment company says ${charge.status} ${status}`);
    await (await post(`${SHIPPING}/v1/parcels`, { order: order.id, customer: order.customer, charge: id })).text();
  },
};
export type Shop = typeof shop;
// A fix can change the running shop, through node's own debugger: see live.ts.
Object.assign(globalThis, { shop });

createServer(async (request, response) => {
  if (request.method === "POST") {
    let body = "";
    for await (const chunk of request) body += String(chunk);
    const order = JSON.parse(body) as Order;
    shop.orders.push(order);
    shop.waiting.push(order);
  }
  response.end(JSON.stringify({ pid: process.pid, orders: shop.orders.length, waiting: shop.waiting.length, jammed: shop.jammed, ...(PAYMENTS ? { declined: shop.declined } : {}) }));
}).listen(Number(process.env["PORT"] ?? 8080), "127.0.0.1");

for (;;) {
  const [next] = shop.waiting;
  if (next) {
    try {
      await shop.charge(next);
      shop.waiting.shift();
      shop.jammed = "";
      continue;
    } catch (error) {
      // What fetch itself says is only "fetch failed". Why is in the cause.
      const { message, cause } = error as Error;
      shop.jammed = `order ${next.id}: ${message}${cause instanceof Error ? `, ${cause.message}` : ""}`;
    }
  }
  await new Promise((done) => setTimeout(done, 50));
}
