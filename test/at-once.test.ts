// A website that is asked at once: the one hole in "nothing leaves". What goes through it, and what must not.
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { type IncomingHttpHeaders, type IncomingMessage, type RequestListener, createServer } from "node:http";
import { request } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { connect } from "node:tls";
import { UNDER_WAY } from "../src/at-once.ts";
import { type Command, MOST, decide, empty, evolve } from "../src/ledger.ts";
import { operator } from "../src/operator.ts";

const MODEL = "api.model.example";
const BANK = "api.payments.example";
const KEY = "sk-the-real-one";
interface Arrived { method: string; path: string; headers: IncomingHttpHeaders; size: number; body: string }

async function setUp(t: TestContext, answer: RequestListener = (_, response) => void response.end('{"ok":true}'), away = false, more = {}) {
  const home = mkdtempSync(join(tmpdir(), "undo-at-once-"));
  execFileSync(join(import.meta.dirname, "../infra/certificates.sh"), [home, MODEL, BANK]);
  const arrived: Arrived[] = [];
  const model = createServer(async (asked, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of asked) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString(), size = Buffer.byteLength(body);
    arrived.push({ method: asked.method!, path: asked.url!, headers: asked.headers, size, body });
    answer(asked, response);
  });
  await new Promise<void>((done) => model.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${away ? 1 : (model.address() as AddressInfo).port}`;
  const routes = JSON.stringify({ [MODEL]: { url, token: "MODEL_KEY", header: "x-api-key", atOnce: ["POST /v1/messages"], ...more }, [BANK]: { url } });
  const running: ChildProcess[] = [];
  t.after(() => {
    for (const child of running) child.kill("SIGKILL");
    model.close();
    model.closeAllConnections();
    rmSync(home, { recursive: true });
  });
  const at = { port: 0 };
  const start = async (crashAt = ""): Promise<ChildProcess> => {
    const gateway = spawn(process.execPath, [join(import.meta.dirname, "gateway-process.ts"), home, routes, "", `${MODEL},${BANK}`], { env: { ...process.env, MODEL_KEY: KEY, UNDO_CRASH_AT: crashAt }, stdio: ["ignore", "pipe", "ignore"] });
    running.push(gateway);
    at.port = await new Promise<number>((done, failed) => {
      gateway.stdout!.once("data", (line) => done(Number(String(line).split(" ")[1])));
      gateway.once("exit", () => failed(new Error("the gateway ended before it listened")));
    });
    return gateway;
  };
  const gateway = await start();
  const ca = readFileSync(join(home, "ca.pem"));
  /** The answer as soon as it begins, still to be read. */
  const ask = (machine: string, body: string | Buffer = "{}", { site = MODEL, method = "POST", path = "/v1/messages?beta=true", headers = {}, signal }: { site?: string; method?: string; path?: string; headers?: Record<string, string>; signal?: AbortSignal } = {}): Promise<IncomingMessage> =>
    new Promise((done, failed) => {
      request({ host: "127.0.0.1", port: at.port, servername: site, ca, method, path, agent: false, headers: { host: site, "x-test-machine": machine, ...headers }, ...(signal ? { signal } : {}) }, done).once("error", failed).end(body);
    });
  const whole = async (response: IncomingMessage): Promise<string> => {
    let text = "";
    for await (const chunk of response) text += String(chunk);
    return text;
  };
  const operate = operator(join(home, "operator.sock"));
  await operate.run({ do: "begin", machine: "a" });
  const seal = async (machine: string): Promise<string> => {
    const { event } = await operate.run({ do: "close-gate", machine });
    assert.ok(event?.is === "gate-closed");
    await operate.run({ do: "seal", machine, ticket: event.ticket, point: "p" });
    return (await operate.ledger()).segments.findLast((segment) => segment.state === "sealed")!.id;
  };
  const undo = (...words: string[]) => spawnSync(process.execPath, [join(import.meta.dirname, "../src/cli.ts"), ...words], { env: { PATH: process.env["PATH"], UNDO_SOCKET: join(home, "operator.sock") }, encoding: "utf8" }).stdout;
  return { home, at, arrived, gateway, start, ask, whole, operate, seal, undo };
}

test("the request goes out at once with our key, and the answer comes back in the pieces it came in", async (t) => {
  let second = (): void => {};
  const { ask, arrived, home } = await setUp(t, (_, response) => {
    response.writeHead(200, { "content-type": "text/event-stream", "request-id": "req_1", "set-cookie": "ours=1" });
    response.write("data: one\n\n");
    second = () => void response.end("data: two\n\n");
  });
  const long = Buffer.from(JSON.stringify({ system: "x".repeat(1_000_000) })); // a conversation is longer than anything that is held may be
  const answer = await ask("a", long, { headers: { "x-api-key": "the program's own", authorization: "Bearer its own", "anthropic-version": "2023-06-01", "content-type": "application/json" } });
  assert.equal(answer.statusCode, 200);
  const pieces = answer[Symbol.asyncIterator]();
  assert.equal(String((await pieces.next()).value), "data: one\n\n", "the first piece, while the rest is still to come");
  second();
  assert.equal(String((await pieces.next()).value), "data: two\n\n");
  assert.deepEqual([answer.headers["content-type"], answer.headers["request-id"], answer.headers["set-cookie"]], ["text/event-stream", "req_1", undefined]);
  const [asked] = arrived;
  assert.deepEqual([asked!.method, asked!.path, asked!.size], ["POST", "/v1/messages?beta=true", long.length]);
  assert.deepEqual([asked!.headers["x-api-key"], asked!.headers.authorization, asked!.headers["anthropic-version"]], [KEY, undefined, "2023-06-01"], "our key, and not the program's");
  assert.ok(!JSON.stringify(answer.headers).includes(KEY), "the machine never sees it");
  for (const file of readdirSync(home, { withFileTypes: true })) if (file.isFile()) assert.ok(!readFileSync(join(home, file.name)).includes(KEY), `it is not in ${file.name}`);
});

test("only what the route names goes out, and only for a machine that has a history", async (t) => {
  const { ask, whole, arrived, operate, seal } = await setUp(t);
  for (const other of [{ path: "/v1/files" }, { path: "/v1/messages/batches" }, { method: "GET" }, { method: "PUT" }, { path: "/v1/messages/" }, { path: "/v1/messages/%2e%2e/files" }, { path: "//elsewhere.example/v1/messages" }]) {
    const answer = await ask("a", other.method === "GET" ? "" : "{}", other);
    assert.equal(answer.statusCode, 403, JSON.stringify(other));
    assert.match(await whole(answer), /only for: POST \/v1\/messages/);
  }
  assert.equal((await ask("stranger")).statusCode, 503);
  const checkpoint = await seal("a");
  await operate.run({ do: "undo", machine: "a", checkpoint });
  assert.equal((await ask("a")).statusCode, 503, "an undone machine may run for a moment, and asks nobody");
  assert.equal(arrived.length, 0);
});

test("what would make the model's company act for the agent is refused, and a person can allow it", async (t) => {
  const { ask, whole, arrived, operate } = await setUp(t);
  const fetches = JSON.stringify({ model: "m", tools: [{ type: "web_fetch_20260318", name: "web_fetch" }], messages: [] });
  const refused = await ask("a", fetches);
  assert.equal(refused.statusCode, 403);
  assert.match(await whole(refused), /this has the tool .*web_fetch_20260318/);
  assert.equal((await ask("a", fetches, { path: "/v1/x/../messages" })).statusCode, 403, "whatever way the path is written");
  assert.equal(arrived.length, 0);
  assert.equal((await operate.ledger()).segments[0]!.atOnce, undefined, "it did not leave, so it is not counted as if it had");

  // What passes goes out as it came, and is said to be what we have read it as.
  const plain = '{ "model": "m", "metadata": {"10": 1.0, "2": 1234567890123456789} }';
  assert.equal((await ask("a", plain, { headers: { "content-type": "application/json; charset=utf-16" } })).statusCode, 200);
  assert.deepEqual([arrived[0]!.body, arrived[0]!.headers["content-type"]], [plain, "application/json"]);

  const allowed = await setUp(t, undefined, false, { outsideTools: true });
  assert.equal((await allowed.ask("a", fetches)).statusCode, 200);
  assert.equal(allowed.arrived[0]!.body, fetches);
});

test("every other website is held as before, and a person sees how often one was asked at once", async (t) => {
  const { ask, whole, arrived, operate, seal, undo, gateway, start } = await setUp(t);
  const checkpoint = await seal("a");
  const held = await ask("a", '{"euros":5}', { site: BANK, path: "/v1/charges" });
  assert.equal(held.statusCode, 202);
  assert.equal((JSON.parse(await whole(held)) as { status: string }).status, "held");
  for (let time = 0; time < 3; time++) assert.equal(await whole(await ask("a")), '{"ok":true}');
  assert.deepEqual(arrived.map(({ path }) => path), Array(3).fill("/v1/messages?beta=true"), "the bank has heard nothing");

  await operate.run({ do: "undo", machine: "a", checkpoint });
  await operate.run({ do: "bind", checkpoint, machine: "b", insteadOf: "a" });
  assert.equal((await ask("b")).statusCode, 200);
  gateway.kill("SIGKILL");
  await start();
  const said = `ASKED AT ONCE, and not held: 4 × POST ${MODEL}/v1/messages`;
  assert.ok(undo("review", await seal("b")).includes(said), "the undone ones too, and after a restart");
  assert.match(undo("ls"), /void {2}a[^\n]*\n {2}ASKED AT ONCE, and not held: 3 ×/);
  assert.deepEqual((await operate.ledger()).effects.map(({ state }) => state), ["discarded"]);
});

test("written down before it leaves: killed in between, it was counted, and all else is as it was", async (t) => {
  const { ask, arrived, gateway, start, operate, whole } = await setUp(t);
  await whole(await ask("a", "{}", { site: BANK }));
  gateway.kill("SIGKILL");
  await start("after-asked-at-once");
  await assert.rejects(ask("a"));
  assert.equal(arrived.length, 0);
  await start();
  const { segments, effects } = await operate.ledger();
  assert.deepEqual(segments[0]!.atOnce, { [`POST ${MODEL}/v1/messages`]: 1 });
  assert.deepEqual(effects.map(({ state }) => state), ["held"]);
  assert.equal((await ask("a")).statusCode, 200, "it asks again, and is answered");
});

test("half an answer never looks like a whole one, and none is said so", async (t) => {
  const { ask, whole } = await setUp(t, (_, response) => {
    response.writeHead(200).write("half of it");
    setTimeout(() => response.destroy(), 50);
  });
  await assert.rejects(whole(await ask("a")));
  const { ask: askNobody, whole: read } = await setUp(t, undefined, true);
  const none = await askNobody("a");
  assert.equal(none.statusCode, 502);
  assert.equal((JSON.parse(await read(none)) as { error: string }).error, "no-answer");
});

test("a program that hangs up ends the question, and a question too large is refused", async (t) => {
  let ended = (): void => {};
  const over = new Promise<void>((done) => (ended = done));
  const { ask, arrived } = await setUp(t, (_, response) => {
    response.once("close", ended);
    response.writeHead(200).write("a long answer");
  });
  const gone = new AbortController();
  const answer = await ask("a", "{}", { signal: gone.signal });
  answer.once("error", () => {});
  gone.abort();
  await over;
  const refused = await ask("a", "", { headers: { "content-length": String(9 * 1024 * 1024) } }).catch((error: Error) => error);
  assert.ok(!(refused instanceof Error) && refused.statusCode === 413);
  refused.destroy();
  assert.equal(arrived.length, 1);
});

test("a machine has only so many questions under way, and an old client is refused", async (t) => {
  const waiting: (() => void)[] = [];
  const { ask, whole, operate, at, home } = await setUp(t, (_, response) => void waiting.push(() => response.end("ok")));
  await operate.run({ do: "begin", machine: "b" });
  const first = Array.from({ length: UNDER_WAY }, () => ask("a"));
  while (waiting.length < UNDER_WAY) await new Promise((done) => setTimeout(done, 10));
  assert.equal((await ask("a")).statusCode, 429);
  const other = ask("b");
  while (waiting.length < UNDER_WAY + 1) await new Promise((done) => setTimeout(done, 10));
  for (const answer of waiting.splice(0)) answer();
  for (const answer of [...first, other]) assert.equal(await whole(await answer), "ok");
  const next = ask("a");
  while (waiting.length < 1) await new Promise((done) => setTimeout(done, 10));
  waiting[0]!();
  assert.equal((await next).statusCode, 200, "and it goes on when they are done");

  const old = connect({ host: "127.0.0.1", port: at.port, servername: MODEL, ca: readFileSync(join(home, "ca.pem")) });
  old.write(`POST /v1/messages HTTP/1.0\r\nhost: ${MODEL}\r\nx-test-machine: a\r\ncontent-length: 2\r\n\r\n{}`);
  let said = "";
  for await (const chunk of old) said += String(chunk);
  assert.match(said, /^HTTP\/1\.1 505 /);
});

test("one agent cannot ask for ever, whatever it was put back from", () => {
  const ledger = empty();
  const run = (command: Command) => {
    const event = decide(ledger, command);
    if (event) evolve(ledger, event);
    return event;
  };
  run({ do: "begin", machine: "a" });
  ledger.segments.get("cp_1")!.atOnce = { "POST x/y": MOST.atOnce - 1 };
  run({ do: "ask-at-once", machine: "a", what: "POST x/y" });
  assert.throws(() => run({ do: "ask-at-once", machine: "a", what: "POST x/y" }), /all it may/);
  run({ do: "begin", machine: "b" });
  assert.ok(run({ do: "ask-at-once", machine: "b", what: "POST x/y" }), "another agent goes on");
});

test("a blind retry of the very same question, under the key it was born with, is answered from what we kept, and the model hears it once", async (t) => {
  const { ask, whole, arrived } = await setUp(t);
  const body = JSON.stringify({ model: "m", messages: [{ role: "user", content: "one" }] });
  const first = await whole(await ask("a", body, { headers: { "idempotency-key": "one" } }));
  const second = await whole(await ask("a", body, { headers: { "idempotency-key": "one" } }));
  assert.equal(second, first, "the very answer, and not a second one");
  assert.equal(arrived.length, 1, "the model heard it once");
  await whole(await ask("a", body, { headers: { "idempotency-key": "two" } }));
  assert.equal(arrived.length, 2, "another key asks again");
  await whole(await ask("a", body));
  assert.equal(arrived.length, 3, "without a key it asks again, as it ever did");
});
