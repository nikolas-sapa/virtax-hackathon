// The gateway with everything real but virtax: here a header, not the worker, says which machine calls.
import { rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { machinesDoor, operatorsDoor } from "../src/gateway.ts";
import { type Routes, Sender } from "../src/sender.ts";
import { Store } from "../src/store.ts";

const [home, routesText] = process.argv.slice(2) as [string, string];
const routes = JSON.parse(routesText) as Routes;
const store = new Store(join(home, "ledger.db"));
const sender = new Sender(store, routes);
store.run({ do: "recover" });

const socket = join(home, "operator.sock");
rmSync(socket, { force: true });
await new Promise<void>((done) => createServer(operatorsDoor(store, sender)).listen(socket, done));
const machines = createServer((request, response) => {
  const machine = request.headers["x-test-machine"];
  void machinesDoor(store, routes, async () => (typeof machine === "string" ? machine : undefined))(request, response);
});
await new Promise<void>((done) => machines.listen(0, "127.0.0.1", done));
console.log((machines.address() as AddressInfo).port);
await sender.drain();
