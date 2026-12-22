// The gateway: a virtax host service, and the only thing an agent's machine can reach.
//
// Two doors. The machines' door is HTTP on the service's address: ask for an effect, or list your own. The
// operator's door is a Unix socket on the server: machines reach every port of this address, so nothing that
// commits or undoes may listen on one.
import { chmodSync, rmSync } from "node:fs";
import { type IncomingMessage, type RequestListener, type Server, type ServerResponse, createServer } from "node:http";
import { dirname, join } from "node:path";
import { hostServiceRuntime } from "virtax";
import { type Code, type Command, Refused, effectsOn, leftBehind, manifestOf, path, toRelease } from "./ledger.ts";
import { type Routes, Sender, crashPoint } from "./sender.ts";
import { Store } from "./store.ts";

const LARGEST = 256 * 1024;
const STATUS: Record<Code, number> = {
  // 503: ask again. A machine just started from a point runs for a moment before it is bound to its history.
  "unknown-machine": 503, "gate-closed": 503,
  "not-found": 404, "key-reused": 422, "already-left": 409,
  "too-much": 429, "below-commit": 409, "gate-open": 409, "wrong-state": 409, "manifest-changed": 409, "not-an-ancestor": 409,
};

const reply = (response: ServerResponse, status: number, body: unknown): void => {
  // One request per connection: an address can pass to another machine, a connection must not outlive that.
  const headers = { "content-type": "application/json", connection: "close", ...(status === 503 ? { "retry-after": "1" } : {}) };
  response.writeHead(status, headers).end(`${JSON.stringify(body)}\n`);
};
const refuse = (response: ServerResponse, error: unknown): void => {
  if (error instanceof SyntaxError) return reply(response, 400, { error: "not-json" });
  if (error instanceof Refused) return reply(response, STATUS[error.code], { error: error.code, message: error.message, ...(error.effect ? { effect_id: error.effect } : {}) });
  console.error(error);
  reply(response, 500, { error: "internal" });
};
async function read(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    if ((size += chunk.length) > LARGEST) throw new Refused("wrong-state", "the request is too large");
    chunks.push(chunk);
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  } catch {
    throw new SyntaxError("not UTF-8");
  }
}

/** Which machine has this address now, by the worker's word and never by the caller's. */
export type WhoIs = (address: string) => Promise<string | undefined>;

export function machinesDoor(store: Store, routes: Routes, whoIs: WhoIs): RequestListener {
  return async (request, response) => {
    try {
      const address = (request.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
      const body = await read(request);
      const route = /^\/effects\/([\w.-]+)$/.exec(request.url ?? "")?.[1];
      // Asked after the body is in, right before the ledger decides: nothing awaits between the two.
      const machine = await whoIs(address);
      const segment = machine === undefined ? undefined : store.ledger.open.get(machine);
      if (machine === undefined || segment === undefined) throw new Refused("unknown-machine", "this machine has no open history");

      if (request.method === "GET" && request.url === "/effects") {
        return reply(response, 200, { effects: effectsOn(store.ledger, segment).map(({ id, route, state }) => ({ effect_id: id, route, state })) });
      }
      if (request.method !== "POST" || !route || !Object.hasOwn(routes, route)) return reply(response, 403, { error: "not-allowed", routes: Object.keys(routes) });

      const key = request.headers["idempotency-key"];
      if (typeof key !== "string" || key === "") return reply(response, 400, { error: "no-key", message: "give an Idempotency-Key, the same one when you ask again" });
      // Only checked, never rewritten: the reviewer sees and the receiver gets the very text that was asked for.
      JSON.parse(body);
      store.run({ do: "ask", machine, key, route, body, repeat: request.headers["undo-repeat"] === "yes" });
      crashPoint("after-held");
      const effect = effectsOn(store.ledger, segment).find((asked) => asked.key === key)!;
      reply(response, 202, { status: effect.state, effect_id: effect.id, message: "held outside this machine; it leaves when a person commits it" });
    } catch (error) {
      refuse(response, error);
    }
  };
}

/** What the operator may ask for. `ask`, `send`, `retry` and `recover` are the gateway's own. */
const OPERATORS: ReadonlySet<string> = new Set(["begin", "close-gate", "open-gate", "seal", "bind", "undo", "commit", "settle", "pass"]);

export function operatorsDoor(store: Store, sender: Sender): RequestListener {
  return async (request, response) => {
    try {
      const body = await read(request);
      const { ledger } = store;
      if (request.method === "GET" && request.url === "/ledger") {
        return reply(response, 200, { segments: [...ledger.segments.values()], effects: [...ledger.effects.values()] });
      }
      const checkpoint = /^\/checkpoints\/(\w+)$/.exec(request.url ?? "")?.[1];
      if (request.method === "GET" && checkpoint) {
        return reply(response, 200, { path: path(ledger, checkpoint), releases: toRelease(ledger, checkpoint), manifest: manifestOf(ledger, checkpoint) });
      }
      const [, machine, back] = /^\/undone\/(\w+)\/(\w+)$/.exec(request.url ?? "") ?? [];
      if (request.method === "GET" && machine && back) return reply(response, 200, { left: leftBehind(ledger, machine, back) });
      if (request.method !== "POST" || request.url !== "/run") return reply(response, 404, { error: "not-found" });

      const command = JSON.parse(body) as Command;
      if (!OPERATORS.has(command.do)) throw new Refused("wrong-state", `an operator cannot ${command.do}`);
      const event = store.run(command);
      crashPoint(`after-${command.do}`);
      if (command.do === "commit" || command.do === "settle" || command.do === "pass") await sender.drain();
      reply(response, 200, { event: event ?? null });
    } catch (error) {
      refuse(response, error);
    }
  };
}

/** The machines' door takes few connections of each address and none for long, so that no guest can shut out another. */
export function guarded(door: RequestListener): Server {
  const server = createServer({ headersTimeout: 5_000, requestTimeout: 10_000, connectionsCheckingInterval: 1_000 }, door);
  const open = new Map<string, number>();
  server.on("connection", (socket) => {
    const from = socket.remoteAddress ?? "";
    const count = (open.get(from) ?? 0) + 1;
    open.set(from, count);
    socket.once("close", () => (open.get(from) === 1 ? open.delete(from) : open.set(from, open.get(from)! - 1)));
    if (count > 32) socket.destroy();
  });
  return server;
}

const listening = (server: Server, at: { path: string } | { host: string; port: number }): Promise<void> =>
  new Promise((done, failed) => server.once("error", failed).listen(at, done));

if (import.meta.main) {
  const runtime = await hostServiceRuntime();
  const { routes } = runtime.config as unknown as { routes: Routes };
  for (const [name, { token }] of Object.entries(routes)) if (token && !process.env[token]) throw new Error(`the route ${name} needs ${token}, which is not set`);
  // Beside the service's files, not among them: a new image replaces those.
  const home = dirname(process.argv.find((argument) => argument.startsWith("--config="))!.slice("--config=".length));
  const store = new Store(join(home, "ledger.db"));
  const sender = new Sender(store, routes);
  store.run({ do: "recover" });

  const socket = join(home, "operator.sock");
  rmSync(socket, { force: true });
  await listening(createServer(operatorsDoor(store, sender)), { path: socket });
  chmodSync(socket, 0o600);
  await listening(guarded(machinesDoor(store, routes, async (address) => (await runtime.whoIs(address))?.id)), { host: runtime.listen, port: 80 });
  console.log(`the gateway listens on ${runtime.listen}, ${store.ledger.count} events kept`);
  await sender.drain();
}
