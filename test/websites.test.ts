// Ordinary programs: they call a website by its name, over HTTPS, and know nothing of keys, gates or checkpoints.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { type IncomingHttpHeaders, createServer } from "node:http";
import { request } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { type TLSSocket, connect } from "node:tls";
import { operator } from "../src/operator.ts";

const SITE = "api.payments.example";
interface Arrived { method: string; path: string; headers: IncomingHttpHeaders; body: Buffer }

async function setUp(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "undo-"));
  execFileSync(join(import.meta.dirname, "../infra/certificates.sh"), [home, SITE]);
  const arrived: Arrived[] = [];
  const website = createServer(async (asked, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of asked) chunks.push(chunk as Buffer);
    arrived.push({ method: asked.method!, path: asked.url!, headers: asked.headers, body: Buffer.concat(chunks) });
    response.end("ok");
  });
  await new Promise<void>((done) => website.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(website.address() as AddressInfo).port}`;
  const routes = JSON.stringify({ [SITE]: { url, token: "SITE_TOKEN" }, pay: { url } });
  const gateway = spawn(process.execPath, [join(import.meta.dirname, "gateway-process.ts"), home, routes], { env: { ...process.env, SITE_TOKEN: "ours" }, stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => {
    gateway.kill("SIGKILL");
    website.close();
    rmSync(home, { recursive: true });
  });
  const port = await new Promise<number>((done, failed) => {
    gateway.stdout.once("data", (line) => done(Number(String(line).split(" ")[1])));
    gateway.once("exit", () => failed(new Error("the gateway ended before it listened")));
  });
  const ca = readFileSync(join(home, "ca.pem"));
  const operate = operator(join(home, "operator.sock"));

  const call = (machine: string, options: { method?: string; path?: string; headers?: Record<string, string>; body?: string | Buffer; signal?: AbortSignal } = {}): Promise<{ status: number; body: Record<string, string> }> =>
    new Promise((done, failed) => {
      const { method = "POST", path = "/", headers = {}, body = "", signal } = options;
      const sent = request({ host: "127.0.0.1", port, servername: SITE, ca, method, path, agent: false, headers: { host: SITE, "x-test-machine": machine, ...headers }, ...(signal ? { signal } : {}) }, async (response) => {
        let text = "";
        for await (const chunk of response) text += String(chunk);
        done({ status: response.statusCode!, body: JSON.parse(text) as Record<string, string> });
      });
      sent.once("error", failed).end(body);
    });
  /** A program that reads its answer when it likes, and closes when it likes. */
  const open = async (machine: string, body: string): Promise<TLSSocket> => {
    const socket = connect({ host: "127.0.0.1", port, servername: SITE, ca });
    await new Promise((done) => socket.once("secureConnect", done));
    socket.write(`POST / HTTP/1.1\r\nhost: ${SITE}\r\nx-test-machine: ${machine}\r\ncontent-length: ${body.length}\r\n\r\n${body}`);
    return socket;
  };
  const closeGate = async (machine: string): Promise<string> => {
    const { event } = await operate.run({ do: "close-gate", machine });
    assert.ok(event?.is === "gate-closed");
    return event.ticket;
  };
  const seal = async (machine: string): Promise<string> => {
    await operate.run({ do: "seal", machine, ticket: await closeGate(machine), point: "p" });
    return (await operate.ledger()).segments.findLast((segment) => segment.state === "sealed")!.id;
  };
  return { call, open, operate, closeGate, seal, arrived };
}
const soon = (ms = 100): Promise<void> => new Promise((done) => setTimeout(done, ms));

test("a request is held whole, shown whole, and sent as it was", async (t) => {
  const { call, operate, seal, arrived } = await setUp(t);
  await operate.run({ do: "begin", machine: "a" });
  const body = Buffer.from([0, 255, 128, 10]);
  const first = await call("a", { method: "PUT", path: "/v1/x/../files?name=%20a", headers: { "content-type": "image/png", "x-api-version": "7", authorization: "Bearer its own", "x-auth": "its own", accesstoken: "its own", "x-api-key": "its own", cookie: "its own" }, body });
  assert.equal(first.status, 202);
  assert.equal(first.body["status"], "held");
  assert.equal((await call("a", { method: "DELETE", path: "/v1/files/3" })).status, 202);
  assert.equal((await call("a", { path: "/v1/text", body: "\ufeffeuros=5&to=Ζωή" })).status, 202);

  const checkpoint = await seal("a");
  const { releases, manifest } = await operate.checkpoint(checkpoint);
  assert.deepEqual(releases[0]!.web, { method: "PUT", path: "/v1/files?name=%20a", headers: { "content-type": "image/png", "x-api-version": "7" }, without: ["authorization", "x-auth", "accesstoken", "x-api-key", "cookie"], binary: true });
  assert.ok(!JSON.stringify(releases).includes("its own"), "a program's own credentials are written down nowhere");
  assert.equal(arrived.length, 0, "nothing has left");

  await operate.run({ do: "commit", checkpoint, manifest });
  assert.deepEqual(arrived.map(({ method, path }) => `${method} ${path}`), ["PUT /v1/files?name=%20a", "DELETE /v1/files/3", "POST /v1/text"]);
  assert.deepEqual(arrived[0]!.body, body);
  assert.equal(arrived[2]!.body.toString(), "\ufeffeuros=5&to=Ζωή");
  assert.equal(arrived[0]!.headers["content-type"], "image/png");
  assert.deepEqual(Object.keys(arrived[2]!.headers).sort(), ["authorization", "connection", "content-length", "host", "idempotency-key"], "we make nothing up");
  assert.equal(arrived[0]!.headers.authorization, "Bearer ours");
  assert.equal(arrived[0]!.headers["idempotency-key"], releases[0]!.id);
});

test("without a key each request counts, and one like another is pointed out", async (t) => {
  const { call, operate } = await setUp(t);
  await operate.run({ do: "begin", machine: "a" });
  for (const headers of [{}, {}, { "idempotency-key": "k" }, { "idempotency-key": "k" }] as Record<string, string>[]) await call("a", { body: "euros=5", headers });
  const { effects } = await operate.ledger();
  assert.deepEqual(effects.map(({ key, like }) => [key, like]), [[undefined, undefined], [undefined, effects[0]!.id], ["k", undefined]]);
});

test("a request during a checkpoint waits, and is after it", async (t) => {
  const { call, operate, closeGate } = await setUp(t);
  await operate.run({ do: "begin", machine: "a" });
  const ticket = await closeGate("a");
  const waiting = call("a", { body: "one" });
  const gaveUp = call("a", { body: "two", signal: AbortSignal.timeout(150) });
  await assert.rejects(gaveUp);
  await soon();
  assert.equal((await operate.ledger()).effects.length, 0);
  await operate.run({ do: "seal", machine: "a", ticket, point: "p" });
  assert.equal((await waiting).status, 202);
  const { segments, effects } = await operate.ledger();
  assert.deepEqual(effects.map(({ body, segment }) => [body, segment]), [["one", segments[1]!.id]], "and the one that gave up waiting was never written down");
});

test("a connection carries one request, so nothing piles up and nothing is held unanswered", async (t) => {
  const { open, operate, closeGate } = await setUp(t);
  await operate.run({ do: "begin", machine: "a" });
  await closeGate("a");
  const socket = await open("a", "one");
  const closed = new Promise((done) => socket.once("close", done));
  socket.on("error", () => {}).resume().write(`POST / HTTP/1.1\r\nhost: ${SITE}\r\nx-test-machine: a\r\ncontent-length: 3\r\n\r\ntwo`);
  await closed;
  await operate.run({ do: "open-gate", machine: "a", ticket: (await closeGate("a")) });
  await soon();
  assert.equal((await operate.ledger()).effects.length, 0);
});

test("a checkpoint waits until the answer is read, and fails if it is not", async (t) => {
  const { call, open, operate, closeGate } = await setUp(t);
  await operate.run({ do: "begin", machine: "a" });
  const slow = await open("a", "one");
  while ((await operate.ledger()).effects.length === 0) await soon(10);
  await assert.rejects(closeGate("a"), /not finished reading/);
  assert.equal((await call("a", { body: "two" })).status, 202, "the gate is open again");

  let closed = false;
  const closing = closeGate("a").then(() => (closed = true));
  await soon(200);
  assert.equal(closed, false);
  slow.resume().end();
  await closing;
});

test("a copy that asks before it has its history waits for it, and an undone machine does not", async (t) => {
  const { call, operate, seal } = await setUp(t);
  await operate.run({ do: "begin", machine: "a" });
  const checkpoint = await seal("a");
  const early = call("copy", { body: "one" });
  await soon();
  await operate.run({ do: "bind", checkpoint, machine: "copy" });
  assert.equal((await early).status, 202);

  // It waits for the end of a checkpoint that never comes: its machine is undone.
  await operate.run({ do: "close-gate", machine: "a" });
  const late = call("a", { body: "two" });
  await soon();
  await operate.run({ do: "undo", machine: "a", checkpoint });
  assert.equal((await late).status, 503);
  assert.equal((await operate.ledger()).effects.length, 1);
});

test("what is not held is refused", async (t) => {
  const { call, operate } = await setUp(t);
  await operate.run({ do: "begin", machine: "a" });
  assert.equal((await call("a", { method: "GET", path: "/v1/balance?secret=1" })).status, 403);
  assert.equal((await call("a", { headers: { host: "example.com" } })).status, 403);
  assert.equal((await call("a", { path: `/effects/${SITE}`, headers: { host: "10.64.255.200", "idempotency-key": "k" }, body: "{}" })).status, 403, "a website is no route of the agents' own");
  assert.equal((await call("a", { path: "*" })).status, 400);
  assert.equal((await call("a", { body: Buffer.alloc(300_000), headers: { "content-length": "300000" } })).status, 413);
  assert.equal((await operate.ledger()).effects.length, 0);
});
