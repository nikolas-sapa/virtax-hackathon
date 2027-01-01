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
import { type Route, deliver, verdict } from "../src/sender.ts";
import type { Effect } from "../src/ledger.ts";

const SITE = "api.payments.example";
interface Arrived { method: string; path: string; headers: IncomingHttpHeaders; body: Buffer }

async function setUp(t: TestContext, guess?: string, said: (at: number, body: string) => string = () => "ok") {
  const home = mkdtempSync(join(tmpdir(), "undo-"));
  execFileSync(join(import.meta.dirname, "../infra/certificates.sh"), [home, SITE]);
  const arrived: Arrived[] = [];
  const website = createServer(async (asked, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of asked) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks);
    arrived.push({ method: asked.method!, path: asked.url!, headers: asked.headers, body });
    response.end(said(arrived.length - 1, String(body)));
  });
  await new Promise<void>((done) => website.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(website.address() as AddressInfo).port}`;
  const routes = JSON.stringify({ [SITE]: { url, token: "SITE_TOKEN", ...(guess === undefined ? {} : { guess }) }, pay: { url } });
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
  // The tests ask as the relay does, with the site's own certificate as a client of ours — it is how the gateway
  // knows a relay's connection from one that reaches it itself.
  const cert = readFileSync(join(home, "site.pem"));
  const key = readFileSync(join(home, "site.key"));
  const operate = operator(join(home, "operator.sock"));

  const call = (machine: string, options: { method?: string; path?: string; headers?: Record<string, string>; body?: string | Buffer; signal?: AbortSignal; relay?: boolean } = {}): Promise<{ status: number; body: Record<string, string> }> =>
    new Promise((done, failed) => {
      const { method = "POST", path = "/", headers = {}, body = "", signal, relay = true } = options;
      const sent = request({ host: "127.0.0.1", port, servername: SITE, ca, ...(relay ? { cert, key } : {}), method, path, agent: false, headers: { host: SITE, "x-test-machine": machine, ...headers }, ...(signal ? { signal } : {}) }, async (response) => {
        let text = "";
        for await (const chunk of response) text += String(chunk);
        done({ status: response.statusCode!, body: JSON.parse(text) as Record<string, string> });
      });
      sent.once("error", failed).end(body);
    });
  /** A program that reads its answer when it likes, and closes when it likes. */
  const open = async (machine: string, body: string, length = `content-length: ${body.length}`): Promise<TLSSocket> => {
    const socket = connect({ host: "127.0.0.1", port, servername: SITE, ca, cert, key });
    await new Promise((done) => socket.once("secureConnect", done));
    socket.write(`POST / HTTP/1.1\r\nhost: ${SITE}\r\nx-test-machine: ${machine}\r\n${length}\r\n\r\n${body}`);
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
  assert.equal((await call("a", { body: Buffer.alloc(20_000_000), headers: { "content-length": "20000000" } })).status, 413, "and hears it while it still sends");
  assert.equal((await operate.ledger()).effects.length, 0);
});

test("a program that sends too much reads its refusal, however slowly it sends and whether or not it says how much", async (t) => {
  const { open, operate } = await setUp(t);
  await operate.run({ do: "begin", machine: "a" });
  const piece = Buffer.alloc(50_000);
  const slowly = async (head: string, framed: (piece: Buffer) => Buffer, end: string): Promise<void> => {
    const socket = await open("a", "", head);
    let said = "";
    socket.on("data", (data) => (said += String(data)));
    const closed = new Promise((done, failed) => socket.once("error", failed).once("close", done));
    for (let sent = 0; sent < 20; sent++) {
      assert.ok(!socket.destroyed && !socket.readableEnded, "the gateway must not hang up on a program that still sends");
      socket.write(framed(piece));
      await soon(20);
    }
    assert.match(said, /^HTTP\/1\.1 413 [^]*too-large/, "and hears it while it still sends");
    socket.end(end);
    await closed;
  };
  await slowly("content-length: 1000000", (body) => body, "");
  await slowly("transfer-encoding: chunked", (body) => Buffer.concat([Buffer.from(`${body.length.toString(16)}\r\n`), body, Buffer.from("\r\n")]), "0\r\n\r\n");
  assert.equal((await operate.ledger()).effects.length, 0);
});

test("a program that never stops sending is hung up on", async (t) => {
  const { open } = await setUp(t);
  const socket = await open("a", "", "content-length: 900000000000");
  const began = Date.now();
  const closed = new Promise((done) => socket.once("close", done));
  socket.on("error", () => {}).resume();
  const piece = Buffer.alloc(1_000_000);
  let sent = 0;
  const pour = (): void => {
    while (!socket.destroyed && socket.write(piece)) sent += piece.length;
    sent += piece.length;
    if (!socket.destroyed) socket.once("drain", pour);
  };
  pour();
  await closed;
  assert.ok(sent < 100_000_000, `it could send ${sent} bytes`);
  assert.ok(Date.now() - began < 5_000, "long before its time was up");
});

test("a guessed site is answered at the checkpoint, and the truth when the same key asks again", async (t) => {
  const { call, operate, seal, arrived } = await setUp(t, '{"status":"paid"}');
  await operate.run({ do: "begin", machine: "a" });
  const waiting = call("a", { path: "/v1/charges", headers: { "idempotency-key": "k" }, body: "euros=9" });
  while ((await operate.ledger()).effects.length === 0) await soon(10);
  assert.equal((await operate.ledger()).effects[0]!.guess, '{"status":"paid"}', "the reviewer sees the guess");
  // A checkpoint may fall while the program waits for its guess: sealing does not fail as half-read.
  const checkpoint = await seal("a");
  const given = await waiting;
  assert.equal(given.status, 200);
  assert.deepEqual(given.body, { status: "paid" });
  assert.equal(arrived.length, 0, "the website has heard nothing");
  const { manifest } = await operate.checkpoint(checkpoint);
  await operate.run({ do: "commit", checkpoint, manifest });
  while ((await operate.ledger()).effects[0]!.state !== "sent") await soon(20);
  assert.equal(arrived.length, 1, "the website got the charge, once");
  assert.equal((await operate.ledger()).effects[0]!.verdict, "wrong", "the truth was not what was guessed");
  // Whoever asks again with the same key — the relay of a machine that was rewound — is told the truth.
  const again = await call("a", { path: "/v1/charges", headers: { "idempotency-key": "k" }, body: "euros=9" });
  assert.equal(again.status, 200);
  assert.equal(again.body["answer"], "200 ok", "the truth, not the guess");
});

test("a checkpoint may fall while a program waits for its guess, and nothing reaches the website", async (t) => {
  const { call, operate, closeGate, arrived } = await setUp(t, '{"status":"paid"}');
  await operate.run({ do: "begin", machine: "a" });
  const waiting = call("a", { path: "/v1/charges", body: "euros=9" });
  while ((await operate.ledger()).effects.length === 0) await soon(10);
  const ticket = await closeGate("a");
  await soon(100);
  await operate.run({ do: "seal", machine: "a", ticket, point: "p" });
  const { segments, effects } = await operate.ledger();
  const checkpoint = segments.findLast((segment) => segment.state === "sealed")!;
  assert.equal(effects[0]!.segment, checkpoint.id, "the checkpoint fell while the request was mid-flight, and holds it");
  assert.deepEqual((await waiting).body, { status: "paid" }, "the guess came once the machine was saved");
  assert.equal(arrived.length, 0);
});

test("a rewound machine has a new id, and asking again with the same key is still answered with the truth", async (t) => {
  const { call, operate, seal } = await setUp(t, '{"status":"paid"}');
  await operate.run({ do: "begin", machine: "a" });
  const waiting = call("a", { path: "/v1/charges", headers: { "idempotency-key": "k" }, body: "euros=9" });
  while ((await operate.ledger()).effects.length === 0) await soon(10);
  const checkpoint = await seal("a");
  assert.deepEqual((await waiting).body, { status: "paid" });
  // The copy of the machine that the undo starts has another id, and is bound to the checkpoint.
  await operate.run({ do: "bind", checkpoint, machine: "b" });
  // Before anyone commits, the truth is not known: held, as ever, and no error.
  const early = await call("b", { path: "/v1/charges", headers: { "idempotency-key": "k" }, body: "euros=9" });
  assert.equal(early.status, 202);
  assert.equal(early.body["status"], "held");
  const { manifest } = await operate.checkpoint(checkpoint);
  await operate.run({ do: "commit", checkpoint, manifest });
  while ((await operate.ledger()).effects[0]!.state !== "sent") await soon(20);
  const told = await call("b", { path: "/v1/charges", headers: { "idempotency-key": "k" }, body: "euros=9" });
  assert.equal(told.status, 200);
  assert.equal(told.body["answer"], "200 ok", "the copy's relay is given the true answer for its program");
});

test("the true answer is compared field by field, with the route's ignored list left out", () => {
  const route: Route = { url: "http://x/", guess: '{"status":"paid"}', ignore: ["time", "request_number"] };
  const served = (guess?: string): Effect =>
    ({ id: "eff_1", segment: "cp_1", machine: "a", key: "k", route: "site", body: "{}", state: "approved", ...(guess === undefined ? {} : { guess }) }) as Effect;
  assert.equal(verdict(route, served('{"status":"paid"}'), "sent", '200 {"status":"paid","time":"now","request_number":"req_9"}'), "right", "the fields that matter are the same");
  assert.equal(verdict(route, served('{"status":"paid"}'), "sent", '200 {"status":"declined","time":"now","request_number":"req_9"}'), "wrong", "the status differs");
  assert.equal(verdict(route, served('{"status":"paid"}'), "sent", '200 {"status":"paid","card":"stolen"}'), "wrong", "a field the guess does not know of counts");
  assert.equal(verdict(route, served('{"status":"paid"}'), "unknown", "500 whatever"), undefined, "in doubt: a person decides");
  assert.equal(verdict(route, served('{"status":"paid"}'), "sent", '201 {"status":"paid"}'), "wrong", "created is distinct unless explicitly allowed");
  const paid = served('{"status":"paid"}');
  const accepted = '202 {"status":"paid"}';
  assert.equal(verdict(route, paid, "sent", accepted), "wrong", "accepted need not mean completed");
  assert.equal(verdict(route, { ...paid, equivalentStatuses: [201] }, "sent", '201 {"status":"paid"}'), "right");
  assert.equal(verdict(route, { ...paid, equivalentStatuses: [201] }, "sent", accepted), "wrong");
  assert.equal(verdict({ ...route, equivalentStatuses: [202] }, { ...paid, equivalentStatuses: [] }, "sent", accepted), "wrong", "changing a route cannot broaden a reviewed guess");
  assert.equal(verdict(route, served('{"status":"paid"}'), "sent", "204 "), "wrong", "an empty answer is not what was guessed");
  assert.equal(verdict(route, served("plain"), "sent", "200 plain"), "right", "a body that is not JSON is compared as it came");
  assert.equal(verdict({ url: "http://x/" }, served(undefined), "sent", "200 anything"), undefined, "an effect served no guess has no verdict");
  assert.equal(verdict({ url: "http://x/", guess: '{"status":"paid"}' }, served(undefined), "sent", "200 anything"), undefined, "a route's guess alone serves nobody");
});

test("the true answer is kept whole for a route that names a guess", async (t) => {
  const log = "x".repeat(3_000);
  const server = createServer((_, response) => response.setHeader("content-type", "application/json").end(`{"status":"paid","log":"${log}"}`));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  const effect = { id: "eff_1", segment: "cp_1", machine: "a", key: "k", route: "site", body: "{}", state: "approved" } as Effect;
  const whole = await deliver({ url: `http://127.0.0.1:${port}/`, guess: '{"status":"paid"}', ignore: ["log"] }, { ...effect, guess: '{"status":"paid"}' });
  assert.equal(whole.as, "sent");
  assert.ok(whole.answer.length > 2_000, "the cap of 2,000 characters is gone for a guessed route");
  assert.equal(verdict({ url: `http://127.0.0.1:${port}/`, ignore: ["log"] }, { ...effect, guess: '{"status":"paid"}' }, whole.as, whole.answer), "right");
  const cut = await deliver({ url: `http://127.0.0.1:${port}/` }, effect);
  assert.ok(cut.answer.startsWith("200 {") && cut.answer.length <= 2_004, "and without a guess, only the first 2,000 characters are kept");
});

test("a later request uses the id of an earlier payment, and the machine never learns the difference", async (t) => {
  // The company says paid, with its true id, and names that id again in the answer to what comes after.
  const answers = [JSON.stringify({ status: "paid", id: "pay_true_9" }), JSON.stringify({ status: "declined", id: "pay_true_9" })];
  const { call, operate, seal, arrived } = await setUp(t, JSON.stringify({ status: "paid", id: "@id" }), () => answers.shift() ?? "{}");
  await operate.run({ do: "begin", machine: "a" });
  const charge = call("a", { path: "/v1/charges", headers: { "idempotency-key": "k1" }, body: "euros=9" });
  while ((await operate.ledger()).effects.length === 0) await soon(10);
  const checkpoint = await seal("a");
  const given = await charge;
  const madeUp = given.body.id!;
  assert.match(madeUp, /^undoid[0-9a-f]{32}$/, "the guess holds an id we made up: long, random, and unlike anything else");
  // The commit releases the charge, and the true id is learned with the true answer, in the same step as the settle.
  const { manifest } = await operate.checkpoint(checkpoint);
  await operate.run({ do: "commit", checkpoint, manifest });
  while ((await operate.ledger()).effects[0]!.state !== "sent") await soon(20);
  const [chargeEffect] = (await operate.ledger()).effects;
  assert.deepEqual(chargeEffect!.made, [madeUp], "the reviewer sees the made-up id");
  assert.deepEqual(chargeEffect!.truth, ["pay_true_9"], "the true id is on disk, in the same place");
  assert.equal(chargeEffect!.verdict, "right", "the true answer, with the true id mapped back, was what was guessed");
  // The machine runs on, and a later request uses the id of the earlier payment.
  const refund = call("a", { path: "/v1/refunds", headers: { "idempotency-key": "k2" }, body: `charge=${madeUp}` });
  while ((await operate.ledger()).effects.length < 2) await soon(10);
  const after = await seal("a");
  // The manifest says which bytes will be replaced by true ones.
  const { manifest: reviewed } = await operate.checkpoint(after);
  assert.match(reviewed, new RegExp(`${madeUp}=pay_true_9`), "the reviewer sees which bytes will be replaced");
  await operate.run({ do: "commit", checkpoint: after, manifest: reviewed });
  while ((await operate.ledger()).effects[1]!.state !== "sent") await soon(20);
  // On the way out, the made-up id was replaced by the true one, and never left as it was.
  const refundArrived = arrived.find(({ path }) => path === "/v1/refunds")!;
  assert.match(String(refundArrived.body), /pay_true_9/, "the true id went out in its place");
  assert.doesNotMatch(String(refundArrived.body), /undoid/, "the made-up id never left");
  // The refund's guess was wrong: the machine is rewound, and the copy's program is told the true answer, with the
  // true id mapped back to the made-up one it stands for.
  assert.equal((await operate.ledger()).effects[1]!.verdict, "wrong");
  await operate.run({ do: "bind", checkpoint: after, machine: "b" });
  const told = await call("b", { path: "/v1/refunds", headers: { "idempotency-key": "k2" }, body: `charge=${madeUp}` });
  const answer = told.body.answer!;
  assert.deepEqual(JSON.parse(answer.slice(answer.indexOf(" ") + 1)), { status: "declined", id: madeUp }, "the truth, with the true id mapped back");
});

test("a made-up id in the path, the query and a header is replaced by the true one, and mapped back", async (t) => {
  const answers = [JSON.stringify({ status: "paid", charge: "ch_true_9" }), JSON.stringify({ status: "paid", charge: "ch_true_9" })];
  const { call, operate, seal, arrived } = await setUp(t, JSON.stringify({ status: "paid", charge: "@id" }), () => answers.shift() ?? "{}");
  await operate.run({ do: "begin", machine: "a" });
  const charge = call("a", { path: "/v1/charges", headers: { "idempotency-key": "k1" }, body: "euros=9" });
  while ((await operate.ledger()).effects.length === 0) await soon(10);
  await seal("a");
  const madeUp = (await charge).body.charge!;
  assert.match(madeUp, /^undoid[0-9a-f]{32}$/);
  // The charge is committed and sent: the company says paid, with its true id, and the true id is on disk in the
  // same step as the settle.
  const first = await seal("a");
  const { manifest: seen } = await operate.checkpoint(first);
  await operate.run({ do: "commit", checkpoint: first, manifest: seen });
  while ((await operate.ledger()).effects[0]!.state !== "sent") await soon(20);
  assert.deepEqual((await operate.ledger()).effects[0]!.truth, ["ch_true_9"], "the true id is on disk");
  // The guess was right, so the machine runs on and uses the made-up id everywhere a payment id goes:
  // in the URL path, in the query string, and in a header of its own.
  const capture = call("a", { path: `/v1/charges/${madeUp}/capture?charge=${madeUp}`, headers: { "idempotency-key": "k2", "x-charge-ref": madeUp }, body: "note=capture" });
  while ((await operate.ledger()).effects.length < 2) await soon(10);
  const checkpoint = await seal("a");
  // The reviewer sees which bytes will be replaced by true ones.
  const { manifest } = await operate.checkpoint(checkpoint);
  assert.match(manifest, new RegExp(`${madeUp}=ch_true_9`), "the reviewer sees the made-up id and what becomes of it");
  await operate.run({ do: "commit", checkpoint, manifest });
  while ((await operate.ledger()).effects[1]!.state !== "sent") await soon(20);
  const askedFor = arrived.find(({ path }) => path.startsWith("/v1/charges/") && path !== "/v1/charges")!;
  assert.match(askedFor.path, /ch_true_9/, "the true id went out in its place");
  assert.doesNotMatch(askedFor.path, /undoid/, "the made-up id never left");
  assert.match(String(askedFor.headers["x-charge-ref"] ?? ""), /ch_true_9/, "the header carried the true id");
  // And the answer coming back names the true id once more; the machine is never told it.
  const copy = await operate.run({ do: "bind", checkpoint, machine: "b" });
  const told = await call(String((copy as { event: { machine: string } }).event?.machine ?? "b"), { path: `/v1/charges/${madeUp}/capture?charge=${madeUp}`, headers: { "idempotency-key": "k2", "x-charge-ref": madeUp }, body: "note=capture" });
  assert.doesNotMatch(told.body.answer ?? "", /ch_true_9/, "the true id never came back as it is");
  assert.match(told.body.answer ?? "", new RegExp(madeUp), "the made-up id stands in the answer the machine sees");
});

test("a machine that reaches us itself, without the relay, is held the ordinary way and never given a guess", async (t) => {
  const { call, operate, seal, arrived } = await setUp(t, JSON.stringify({ status: "paid" }));
  await operate.run({ do: "begin", machine: "a" });
  // Two ordinary programs of a machine without the relay ask the guessed site at the same time: no keys, and no
  // certificate of ours, for none was given to that machine. Both are held, as ever; neither is given a guess.
  const one = call("a", { path: "/v1/charges", body: "card=4000000000000002", relay: false });
  const two = call("a", { path: "/v1/charges", body: "card=4242424242424242", relay: false });
  while ((await operate.ledger()).effects.length < 2) await soon(10);
  await seal("a");
  for (const each of [one, two]) {
    const answer = await each;
    assert.equal(answer.status, 202, "held, as ever");
    assert.equal(answer.body.status, "held", "no guess, for nothing would tell this machine the truth");
  }
  assert.equal(arrived.length, 0, "the website has heard nothing");
  // And what was recorded holds no guess: the reviewer is not asked to approve one.
  for (const effect of (await operate.ledger()).effects) assert.equal(effect.guess, undefined, "no guess was recorded for a machine without the relay");
});

/** A charge that was given a guess with an id of ours in it, and what the machine then asked for with that id. */
async function charged(t: TestContext, trueId: string, next: (madeUp: string) => { path: string; headers?: Record<string, string>; body: string | Buffer }) {
  const site = await setUp(t, JSON.stringify({ status: "paid", id: "@id" }), () => JSON.stringify({ status: "paid", id: trueId }));
  const { call, operate, seal } = site;
  await operate.run({ do: "begin", machine: "a" });
  const charge = call("a", { path: "/v1/charges", headers: { "idempotency-key": "k1" }, body: "euros=9" });
  while ((await operate.ledger()).effects.length === 0) await soon(10);
  const asked = await seal("a");
  const madeUp = (await charge).body.id!;
  void call("a", { ...next(madeUp), headers: { "idempotency-key": "k2", ...next(madeUp).headers } }).catch(() => {});
  while ((await operate.ledger()).effects.length < 2) await soon(10);
  const checkpoint = await seal("a");
  const { manifest } = await operate.checkpoint(checkpoint);
  await operate.run({ do: "commit", checkpoint, manifest });
  return { ...site, asked, madeUp, manifest };
}

for (const trueId of ["7", "200", "", "x&euros=999", 'a"b', "../../v1/refunds"])
  test(`a true id that cannot safely stand in for ours, ${JSON.stringify(trueId)}, is a wrong guess, and the program is told it as it is`, async (t) => {
    const { call, operate, arrived, asked } = await charged(t, trueId, (madeUp) => ({ path: "/v1/refunds", body: `charge=${madeUp}` }));
    const { effects } = await operate.ledger();
    assert.equal(effects[0]!.verdict, "wrong");
    assert.deepEqual(arrived.map(({ path }) => path), ["/v1/charges"], "what was asked for with our id never leaves");
    await operate.run({ do: "undo", machine: "a", checkpoint: asked });
    await operate.run({ do: "bind", checkpoint: asked, machine: "b", insteadOf: "a" });
    const told = await call("b", { path: "/v1/charges", headers: { "idempotency-key": "k1" }, body: "euros=9" });
    assert.equal(told.body.answer, `200 ${JSON.stringify({ status: "paid", id: trueId })}`);
  });

test("our id inside a file that is not text is replaced too, and no other byte changes", async (t) => {
  const file = (id: string): Buffer => Buffer.concat([Buffer.from([0, 255, 128]), Buffer.from(`charge=${id};`), Buffer.from([254, 10])]);
  const { arrived, madeUp, manifest, operate } = await charged(t, "ch_true_9", (id) => ({ path: `/v1/charges/${id}/receipt`, headers: { "content-type": "application/octet-stream" }, body: file(id) }));
  assert.equal((await operate.ledger()).effects[1]!.web!.binary, true);
  assert.match(manifest, new RegExp(`${madeUp}=`), "the reviewer is told");
  assert.equal(arrived[1]?.path, "/v1/charges/ch_true_9/receipt");
  assert.deepEqual(arrived[1]?.body, file("ch_true_9"));
});

test("our id whose true one nobody knows does not leave inside a file either", async (t) => {
  const { arrived } = await charged(t, "7", (id) => ({ path: "/v1/files", body: Buffer.concat([Buffer.from([0, 255]), Buffer.from(id)]) }));
  assert.deepEqual(arrived.map(({ path }) => path), ["/v1/charges"]);
});
