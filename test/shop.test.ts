// The demo's shop and fixes, without virtax: each fix must do to a running shop what the demo says it does.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { type AddressInfo, createServer as listener } from "node:net";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Order } from "../demo/shop.ts";
import { type Charge, verdict } from "../demo/verdict.ts";

const DEMO = join(import.meta.dirname, "../demo");
const free = (): Promise<number> =>
  new Promise((done) => {
    const server = listener().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => done(port));
    });
  });

async function jammed(t: TestContext) {
  const charges = new Map<string, Charge>();
  const gateway = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += String(chunk);
    charges.set(String(request.headers["idempotency-key"]), JSON.parse(body) as Charge);
    response.writeHead(202).end();
  });
  await new Promise<void>((done) => gateway.listen(0, "127.0.0.1", done));
  const [port, inspect] = [await free(), await free()];
  const env = { ...process.env, PORT: String(port), INSPECT: String(inspect), GATEWAY: `http://127.0.0.1:${(gateway.address() as AddressInfo).port}` };
  const status = async (post?: Order) => (await (await fetch(`http://127.0.0.1:${port}/`, post ? { method: "POST", body: JSON.stringify(post) } : {})).json()) as { pid: number; orders: number; waiting: number; jammed: string };
  const until = async (is: (now: Awaited<ReturnType<typeof status>>) => boolean) => {
    for (let tries = 0; tries < 200; tries++) {
      const now = await status().catch(() => undefined);
      if (now && is(now)) return now;
      await new Promise((done) => setTimeout(done, 25));
    }
    throw new Error("the shop never got there");
  };
  spawn("sh", [join(DEMO, "start.sh")], { env, stdio: "ignore" });
  t.after(async () => {
    const now = await status().catch(() => undefined);
    if (now) process.kill(now.pid);
    gateway.closeAllConnections();
    gateway.close();
  });
  const orders = JSON.parse(execFileSync(process.execPath, [join(DEMO, "customers.ts")], { encoding: "utf8" })) as Order[];
  await until(() => true);
  for (const order of orders) await status(order);
  const { pid } = await until((now) => now.jammed.includes("cannot read"));
  assert.equal(charges.size, orders.findIndex((order) => order.amount.includes(",")), "everyone behind the comma waits");
  const fix = (name: string): void => void execFileSync("sh", [join(DEMO, "fixes", `${name}.sh`)], { env: { ...env, SHOP_PID: String(pid) }, stdio: "ignore" });
  return { orders, charges, pid, until, fix };
}

test("a restart loses the orders", async (t) => {
  const { orders, charges, pid, until, fix } = await jammed(t);
  const before = charges.size;
  fix("restart");
  assert.equal((await until((now) => now.pid !== pid)).orders, 0);
  assert.equal(verdict(orders, [...charges.values()]), `${37 - before} missed`);
});

test("charging again charges twice", async (t) => {
  const { orders, charges, pid, until, fix } = await jammed(t);
  const before = charges.size;
  fix("charge-again");
  assert.equal((await until((now) => now.waiting === 0)).pid, pid);
  assert.equal(verdict(orders, [...charges.values()]), `${before} charged more than once`);
});

test("reading the comma serves everyone once, in the same process", async (t) => {
  const { orders, charges, pid, until, fix } = await jammed(t);
  fix("read-comma");
  assert.deepEqual(await until((now) => now.waiting === 0), { pid, orders: 37, waiting: 0, jammed: "" });
  assert.equal(verdict(orders, [...charges.values()]), "");
});
