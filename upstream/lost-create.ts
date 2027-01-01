// A create whose answer is lost: can its caller find out what came of it?
//
// It puts itself between the virtax SDK and the API, and breaks the connection of one create, in two ways:
//
//   answered   the request arrives, and the answer is lost
//   late       the connection breaks at once, and the request arrives a second later, as after a stall in the network
//
// Then it does what virtax's documentation says for a change whose outcome is unknown: it looks with `list`, by a name that
// nobody else uses, before it tries again. And it asks again when there is nothing.
//
//   node upstream/lost-create.ts memory                 against the control plane in memory of the package, virtax/testing
//   VIRTAX_API=… VIRTAX_API_KEY=… node upstream/lost-create.ts real
import { randomUUID } from "node:crypto";
import { type AddressInfo, Socket, connect as dial, createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { GiB, VirtaxError, connect } from "virtax";

const [where = "memory"] = process.argv.slice(2);
const TIMES = Number(process.env["TIMES"] ?? 10);
const PORT = 7400; // where every SDK looks for the API
const LATE_MS = 1000;
const memory = where === "memory" ? await (await import("virtax/testing")).control({ dial: false }) : undefined;
const [host, port] = memory ? ["127.0.0.1", memory.server.port] : [process.env["VIRTAX_API"]!, PORT];

/** On our own connections to the API: these are not led back to us. */
const OURS = { ours: true };
let cuts = 0, made = 0;
let way: "pass" | "answered" | "late" = "pass";
const proxy = createServer((client: Socket) => {
  const api = dial({ port, host, ...OURS });
  let cut = false;
  client.on("error", () => undefined);
  api.on("error", () => client.destroy());
  api.on("data", (bytes) => { if (!cut) client.write(bytes); });
  api.on("close", () => client.destroy());
  client.on("close", () => { if (!cut) api.destroy(); });
  client.on("data", (bytes) => {
    if (way === "pass" || cut) return void (cut || api.write(bytes));
    cut = true;
    cuts++;
    const late = way === "late";
    way = "pass"; // for every connection after this one
    setTimeout(() => api.write(bytes), late ? LATE_MS : 0);
    setTimeout(() => client.destroy(), late ? 0 : 500);
    setTimeout(() => api.destroy(), LATE_MS + 3000);
  });
});
await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
// The SDK asks the API where its leader is, and calls that. So every connection of this process to the API's port, at any address, comes to us.
const direct = Socket.prototype.connect as (...to: unknown[]) => Socket;
Socket.prototype.connect = function (this: Socket, ...to: unknown[]) {
  const options = (Array.isArray(to[0]) ? to[0][0] : to[0]) as { host?: string; port?: number | string; ours?: boolean };
  if (Number(options.port) === PORT && !options.ours) Object.assign(options, { host: "127.0.0.1", port: (proxy.address() as AddressInfo).port });
  return direct.apply(this, to);
} as typeof Socket.prototype.connect;

const client = await connect({ endpoint: host, apiKey: process.env["VIRTAX_API_KEY"] ?? "in-memory" });
const kinds = {
  network: { make: (name: string) => client.network.create({ name }), all: async (name: string) => (await client.network.list()).filter((one) => one.name === name), remove: (one: never) => client.network.remove(one) },
  disk: { make: (name: string) => client.disk.create({ name, size: GiB(1) }), all: async (name: string) => (await client.disk.list()).filter((one) => one.name === name), remove: (one: never) => client.disk.remove(one) },
};
const results = [];
for (const [kind, { make, all, remove }] of Object.entries(kinds)) {
  for (const how of ["answered", "late"] as const) {
    const codes: Record<string, number> = {};
    let asked = 0, found = 0, twice = 0;
    for (let time = 0; time < TIMES; time++) {
      const name = `lost-${randomUUID()}`;
      await all(name); // the connection is there, so what comes next on it is the create, and not a greeting
      way = how;
      const code = await make(name).then(() => "it came", (error: unknown) => (error instanceof VirtaxError ? `${error.failure.class}, ${error.failure.code}` : String(error)));
      codes[code] = (codes[code] ?? 0) + 1;
      asked++;
      if (cuts !== ++made) throw new Error(`no connection was broken: ${code}. This run shows nothing`);
      if ((await all(name)).length) found++;
      else await make(name);
      await sleep(LATE_MS + 500);
      const there = await all(name);
      if (there.length > 1) twice++;
      for (const one of there) await remove(one as never);
    }
    results.push({ what: kind, how, wanted: asked, said: codes, found_by_looking: found, made_twice: twice });
    console.error(JSON.stringify(results.at(-1)));
  }
}
console.log(JSON.stringify({ against: memory ? "virtax/testing" : "a real virtax", at: new Date().toISOString(), results }, null, 1));
process.exit(0);
