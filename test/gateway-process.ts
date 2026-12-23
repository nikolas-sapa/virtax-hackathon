// The gateway with everything real but virtax: here a header, not the worker, says which machine calls.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { X509Certificate } from "node:crypto";
import { type RequestListener, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { guarded, machinesDoor, operatorsDoor } from "../src/gateway.ts";
import { Lines } from "../src/lines.ts";
import { type Routes, Sender } from "../src/sender.ts";
import { Store } from "../src/store.ts";

const [home, routesText, at, sites] = process.argv.slice(2) as [string, string, string?, string?];
const routes = JSON.parse(routesText) as Routes;
const store = new Store(join(home, "ledger.db"));
const sender = new Sender(store, routes);
store.run({ do: "recover" });

const lines = new Lines();
const socket = join(home, "operator.sock");
rmSync(socket, { force: true });
await new Promise<void>((done) => createServer(operatorsDoor(store, sender, undefined, lines)).listen(socket, done));
// With certificates in `home` it stands in for a website too, over HTTPS.
const tls = existsSync(join(home, "site.pem")) ? { cert: readFileSync(join(home, "site.pem"), "utf8"), key: readFileSync(join(home, "site.key"), "utf8") } : undefined;
const door: RequestListener = (request, response) => {
  const machine = request.headers["x-test-machine"];
  delete request.headers["x-test-machine"];
  // The sites are the hosts that stand for websites here; without TLS, a test names them itself. With TLS, only
  // the relay's connections may be given a guess: it alone holds the site's key, and shows its certificate.
  const called = sites ? sites.split(",") : tls ? ["api.payments.example"] : [];
  const relay = tls ? new X509Certificate(tls.cert).fingerprint256 : undefined;
  void machinesDoor(store, routes, async () => (typeof machine === "string" ? machine : undefined), called, lines, relay, () => void sender.drain())(request, response);
};
const ports: number[] = [];
const base = at ? Number(at) : 0;
for (const machines of [guarded(door), ...(tls ? [guarded(door, tls)] : [])]) {
  // Fixed ports, when one is given, so that a gateway that ends and starts again is found at the same addresses.
  await new Promise<void>((done) => machines.listen({ port: base === 0 ? 0 : base + ports.length, host: "127.0.0.1" }, done));
  ports.push((machines.address() as AddressInfo).port);
}
console.log(ports.join(" "));
await sender.drain();
