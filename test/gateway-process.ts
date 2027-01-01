// The gateway with everything real but virtax: here a header, not the worker, says which machine calls.
//
// A group has a file, group.json in `home`: `names` are its machines and the ports of their programs, and `doors` one more port
// for each of them, on which only that machine calls. Which machine that is now, who.json says, and is read at each call.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { X509Certificate } from "node:crypto";
import { type RequestListener, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { Group } from "../src/group.ts";
import { guarded, machinesDoor, operatorsDoor } from "../src/gateway.ts";
import { Lines } from "../src/lines.ts";
import { type Routes, Sender } from "../src/sender.ts";
import { Store } from "../src/store.ts";

const [home, routesText, at, sites] = process.argv.slice(2) as [string, string, string?, string?];
const routes = JSON.parse(routesText) as Routes;
const lines = new Lines();
const store = new Store(join(home, "ledger.db"), () => lines.changed());
const kept = join(home, "group.json");
const { names: group = {}, doors = {} } = (existsSync(kept) ? JSON.parse(readFileSync(kept, "utf8")) : {}) as { names?: Group; doors?: Record<string, number> };
const sender = new Sender(store, routes);
store.run({ do: "recover" });

const socket = join(home, "operator.sock");
rmSync(socket, { force: true });
await new Promise<void>((done) => createServer(operatorsDoor(store, sender, { address: "", sites: [], ca: "", cut: "", group: Object.keys(group) }, lines)).listen(socket, done));
// With certificates in `home` it stands in for a website too, over HTTPS.
const tls = existsSync(join(home, "site.pem")) ? { cert: readFileSync(join(home, "site.pem"), "utf8"), key: readFileSync(join(home, "site.key"), "utf8") } : undefined;
// The sites are the hosts that stand for websites here; without TLS, a test names them itself. With TLS, only
// the relay's connections may be given a guess: it alone holds the site's key, and shows its certificate.
const called = sites ? sites.split(",") : tls ? ["api.payments.example"] : [];
const relay = tls ? new X509Certificate(tls.cert).fingerprint256 : undefined;
/** One for each machine, and kept: the real gateway is one for all, and remembers. */
const kinds = new Map<string | undefined, RequestListener>();
const door: RequestListener = (request, response) => {
  const name = Object.entries(doors).find(([, port]) => port === request.socket.localPort)?.[0];
  const said = name ? (JSON.parse(readFileSync(join(home, "who.json"), "utf8")) as Record<string, string>)[name] : request.headers["x-test-machine"];
  const machine = typeof said === "string" ? said : undefined;
  delete request.headers["x-test-machine"];
  if (!kinds.has(machine)) kinds.set(machine, machinesDoor(store, routes, async () => machine, called, lines, relay, () => void sender.drain(), group));
  kinds.get(machine)!(request, response);
};
for (const port of Object.values(doors)) await new Promise<void>((done) => guarded(door, tls).listen({ port, host: "127.0.0.1" }, done));
const ports: number[] = [];
const base = at ? Number(at) : 0;
for (const machines of [guarded(door), ...(tls ? [guarded(door, tls)] : [])]) {
  // Fixed ports, when one is given, so that a gateway that ends and starts again is found at the same addresses.
  await new Promise<void>((done) => machines.listen({ port: base === 0 ? 0 : base + ports.length, host: "127.0.0.1" }, done));
  ports.push((machines.address() as AddressInfo).port);
}
console.log(ports.join(" "));
await sender.drain();
