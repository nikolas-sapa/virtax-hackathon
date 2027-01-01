// Two machines that talk: their two relays, the real gateway, and ordinary programs that know nothing of us.
//
// Each machine is a door of its own here, and who.json says which machine is behind it, as the worker does on a server. What a
// COPY of a machine does is a matter of virtax, and is tested there (#98).
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { type IncomingHttpHeaders, type ServerResponse, createServer } from "node:http";
import { request } from "node:https";
import { type AddressInfo, createServer as listener } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { HUB } from "../src/group.ts";
import { operator } from "../src/operator.ts";

const SITE = "api.payments.example";
const GUESS = '{"status":"paid"}';
const FRONT = "front.internal", WAREHOUSE = "warehouse.internal";

let python: string | undefined;
try {
  execFileSync("python3", ["--version"]);
  python = "python3";
} catch { /* not here */ }
const skip = python === undefined ? "no python3 here" : false;
const soon = (ms = 20): Promise<void> => new Promise((done) => setTimeout(done, ms));
async function until<Value>(what: string, look: () => Promise<Value | undefined | false> | Value | undefined | false): Promise<Value> {
  for (const over = Date.now() + 20_000; Date.now() < over; await soon()) {
    const seen = await look();
    if (seen) return seen;
  }
  throw new Error(`it never happened: ${what}`);
}
const free = async (count: number): Promise<number[]> => {
  const all = await Promise.all(Array.from({ length: count }, () => new Promise<ReturnType<typeof listener>>((done) => { const one = listener().listen(0, "127.0.0.1", () => done(one)); })));
  const ports = all.map((one) => (one.address() as AddressInfo).port);
  await Promise.all(all.map((one) => new Promise((done) => one.close(done))));
  return ports;
};

interface Arrived { method: string; path: string; headers: IncomingHttpHeaders; body: Buffer }
interface Answer { status: number; headers: IncomingHttpHeaders; body: Buffer }
type Program = (asked: Arrived, response: ServerResponse) => void | Promise<void>;

async function setUp(t: TestContext, programs: { [FRONT]?: Program; [WAREHOUSE]?: Program } = {}, crashAt?: string) {
  const home = mkdtempSync(join(tmpdir(), "undo-group-"));
  execFileSync(join(import.meta.dirname, "../infra/certificates.sh"), [home, SITE, FRONT, WAREHOUSE, HUB]);
  const names = [FRONT, WAREHOUSE] as const;
  const ends: (() => void)[] = [];
  const ports = await free(5);
  const doors = { [FRONT]: ports[0]!, [WAREHOUSE]: ports[1]! };
  const relays = { [FRONT]: ports[2]!, [WAREHOUSE]: ports[3]! };
  const arrived = { [FRONT]: [] as Arrived[], [WAREHOUSE]: [] as Arrived[] };
  const listens: Record<string, number> = {};
  for (const name of names) {
    const program = createServer(async (asked, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of asked) chunks.push(chunk as Buffer);
      const one = { method: asked.method!, path: asked.url!, headers: asked.headers, body: Buffer.concat(chunks) };
      arrived[name].push(one);
      await (programs[name] ?? ((_, answer) => void answer.end("ok")))(one, response);
    });
    await new Promise<void>((done) => program.listen(0, "127.0.0.1", done));
    listens[name] = (program.address() as AddressInfo).port;
    ends.push(() => (program.closeAllConnections(), program.close()));
  }
  writeFileSync(join(home, "group.json"), JSON.stringify({ names: listens, doors }));
  const who: Record<string, string> = { [FRONT]: "a", [WAREHOUSE]: "b" };
  const sayWho = (): void => writeFileSync(join(home, "who.json"), JSON.stringify(who));
  sayWho();

  let gateway: ChildProcess;
  const up = async (at?: string): Promise<void> => {
    gateway = spawn(process.execPath, [join(import.meta.dirname, "gateway-process.ts"), home, JSON.stringify({ [SITE]: { url: "http://127.0.0.1:1", guess: GUESS } })], { stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, ...(at ? { UNDO_CRASH_AT: at } : {}) } });
    await new Promise<void>((done, failed) => {
      gateway.stdout!.once("data", () => done());
      gateway.once("exit", () => failed(new Error("the gateway ended before it listened")));
    });
  };
  const ended = (): Promise<void> => new Promise((done) => (gateway.exitCode === null && gateway.signalCode === null ? gateway.once("exit", () => done()) : done()));
  await up(crashAt);
  const running: Record<string, ChildProcess> = {};
  const said: Record<string, string> = {};
  const startRelay = async (name: typeof FRONT | typeof WAREHOUSE): Promise<void> => {
    const relay = spawn(python!, [join(import.meta.dirname, "../guest/relay.py"), `127.0.0.1:${doors[name]}`, join(home, "site.pem"), join(home, "site.key"), join(home, "ca.pem"), `127.0.0.1:${relays[name]}`, `--group=${names.join(",")}`], { env: { ...process.env, UNDO_INBOX: join(home, who[name] + ".sqlite") }, stdio: ["ignore", "ignore", "pipe"] });
    said[name] = "";
    relay.stderr!.on("data", (chunk: Buffer) => (said[name] += String(chunk)));
    running[name] = relay;
    await until("the relay listens", () => said[name]!.includes("listens on"));
  };
  await Promise.all(names.map(startRelay));
  t.after(() => {
    for (const relay of Object.values(running)) relay.kill("SIGKILL");
    gateway.kill("SIGKILL");
    for (const end of ends) end();
    rmSync(home, { recursive: true });
  });
  const operate = operator(join(home, "operator.sock"));
  await operate.run({ do: "begin", machine: "a", name: FRONT });
  await operate.run({ do: "begin", machine: "b", name: WAREHOUSE });

  const ca = readFileSync(join(home, "ca.pem"));
  /** A program in `from` calls `to`, as it would call any website. */
  const call = (from: typeof FRONT | typeof WAREHOUSE, to: string, options: { method?: string; path?: string; headers?: Record<string, string | string[]>; body?: string | Buffer; signal?: AbortSignal } = {}): Promise<Answer> =>
    new Promise((done, failed) => {
      const { method = "POST", path = "/", headers = {}, body, signal } = options;
      request({ host: "127.0.0.1", port: relays[from], servername: to, ca, method, path, agent: false, headers: { host: to, ...headers }, ...(signal ? { signal } : {}) }, async (response) => {
        const chunks: Buffer[] = [];
        for await (const chunk of response) chunks.push(chunk as Buffer);
        done({ status: response.statusCode!, headers: response.headers, body: Buffer.concat(chunks) });
      }).once("error", failed).end(body);
    });
  /** What root in a machine can ask the gateway, with the relay's certificate. */
  const hub = (from: typeof FRONT | typeof WAREHOUSE, path: string, body: unknown): Promise<number> =>
    new Promise((done, failed) => {
      const [cert, key] = ["site.pem", "site.key"].map((file) => readFileSync(join(home, file)));
      request({ host: "127.0.0.1", port: doors[from], servername: HUB, ca, cert, key, method: "POST", path, agent: false, headers: { host: HUB, "x-undo-relay": "1" } }, (response) => void response.resume().once("end", () => done(response.statusCode!)))
        .once("error", failed).end(JSON.stringify(body));
    });
  const save = async (machine: string): Promise<void> => {
    const { event } = await operate.run({ do: "close-gate", machine });
    assert.ok(event?.is === "gate-closed");
    await operate.run({ do: "seal", machine, ticket: event.ticket, point: "p" });
  };
  return { home, call, hub, operate, save, arrived, said, running, startRelay, up, ended, die: () => gateway.kill("SIGKILL"), become: (name: string, machine: string) => ((who[name] = machine), sayWho()) };
}

test("machines call each other as they would call any website: method, path, headers, bytes and status", { skip }, async (t) => {
  const bytes = Buffer.from([0, 255, 128, 10]);
  const { call, operate, arrived } = await setUp(t, {
    [WAREHOUSE]: ({ method, path }, response) => {
      if (path === "/nothing") return void response.writeHead(204).end();
      if (path === "/missing") return void response.writeHead(404, { "content-type": "text/plain" }).end("no such parcel");
      response.writeHead(201, { "content-type": "image/png", "set-cookie": ["one=1", "two=2"], "x-parcel": "7" }).end(method === "HEAD" ? undefined : bytes);
    },
  });
  const got = await call(FRONT, WAREHOUSE, { method: "GET", path: "/parcels?of=%20a" });
  assert.equal(got.status, 201);
  assert.equal(got.headers["content-type"], "image/png");
  assert.deepEqual(got.headers["set-cookie"], ["one=1", "two=2"]);
  assert.equal(got.headers["x-parcel"], "7");
  assert.deepEqual(got.body, bytes);

  await call(FRONT, WAREHOUSE, { headers: { "x-many": ["1", "2"], accept: ["a/a", "b/b"] } });
  assert.deepEqual([arrived[WAREHOUSE].at(-1)!.headers["x-many"], arrived[WAREHOUSE].at(-1)!.headers.accept], ["1, 2", "a/a, b/b"], "none is lost of a header that comes twice");
  const headers = { authorization: "Bearer theirs", cookie: "one=1", "idempotency-key": "their own", "x-undo-key": "not for us to believe" };
  await call(FRONT, WAREHOUSE, { path: "/pack?token=theirs", headers, body: bytes });
  const { headers: came, ...packed } = arrived[WAREHOUSE].at(-1)!;
  assert.deepEqual(packed, { method: "POST", path: "/pack?token=theirs", body: bytes });
  assert.deepEqual([came.host, came.authorization, came.cookie, came["idempotency-key"], came["x-undo-key"]], [WAREHOUSE, "Bearer theirs", "one=1", "their own", undefined]);
  assert.equal(String((await call(FRONT, WAREHOUSE, { method: "GET", path: "/missing" })).body), "no such parcel");
  assert.equal((await call(FRONT, WAREHOUSE, { method: "GET", path: "/missing" })).status, 404);
  assert.equal((await call(FRONT, WAREHOUSE, { method: "DELETE", path: "/nothing" })).status, 204);
  assert.equal((await call(FRONT, WAREHOUSE, { method: "HEAD" })).status, 201);

  const { effects, messages, replies } = await operate.ledger();
  assert.deepEqual([effects.length, messages.length, replies.length], [0, 7, 7], "nothing of it waits for a person");
  assert.ok(!JSON.stringify(messages).includes("theirs"), "and passwords are shown to nobody");
  assert.equal((await call(FRONT, SITE, { method: "GET" })).status, 403, "a website is still not asked for anything");
});

test("one machine answers only after it has asked the other back", { skip }, async (t) => {
  const { call, arrived } = await setUp(t, {
    [FRONT]: ({ path }, response) => void response.end(`you are at ${path}`),
    [WAREHOUSE]: async (_, response) => void response.end(`asked back: ${(await call(WAREHOUSE, FRONT, { method: "GET", path: "/address" })).body}`),
  });
  assert.equal(String((await call(FRONT, WAREHOUSE)).body), "asked back: you are at /address");
  assert.equal(String((await call(FRONT, FRONT, { method: "GET", path: "/self" })).body), "you are at /self", "and a machine may call itself");
  assert.deepEqual([arrived[FRONT].length, arrived[WAREHOUSE].length], [2, 1]);
});

test("many calls at once, both ways: each arrives once, and each gets its own answer", { skip }, async (t) => {
  const echo: Program = async ({ body }, response) => (await soon(Number(body) % 7), void response.end(`heard ${body}`));
  const { call, arrived } = await setUp(t, { [FRONT]: echo, [WAREHOUSE]: echo });
  const all = await Promise.all(Array.from({ length: 80 }, async (_, at) => String((await call(at % 2 ? FRONT : WAREHOUSE, at % 2 ? WAREHOUSE : FRONT, { body: String(at) })).body)));
  assert.deepEqual(all, Array.from({ length: 80 }, (_, at) => `heard ${at}`));
  assert.deepEqual([...arrived[FRONT], ...arrived[WAREHOUSE]].map(({ body }) => Number(body)).sort((one, other) => one - other), Array.from({ length: 80 }, (_, at) => at));
});

test("a hundred and forty calls wait at once, and the machine that made them is asked back before it has any answer", { skip }, async (t) => {
  const { call, arrived } = await setUp(t, {
    [FRONT]: ({ path }, response) => void response.end(path),
    [WAREHOUSE]: async ({ body }, response) => void response.end((await call(WAREHOUSE, FRONT, { method: "GET", path: `/${body}` })).body),
  });
  // Not in the same instant: a system lets only so many connections begin at once.
  const all = await Promise.all(Array.from({ length: 140 }, async (_, at) => (await soon(at), String((await call(FRONT, WAREHOUSE, { body: String(at) })).body))));
  assert.deepEqual(all, Array.from({ length: 140 }, (_, at) => `/${at}`));
  assert.deepEqual([arrived[FRONT].length, arrived[WAREHOUSE].length], [140, 140]);
});

test("a program is asked once, also when its answer cannot be kept, and the one who waits is told", { skip }, async (t) => {
  const answers: Buffer[] = [Buffer.alloc(200_000), Buffer.alloc(250_000, "\u0001"), Buffer.alloc(250_000, 255), Buffer.from('"\\'.repeat(100_000))];
  const { call, operate, arrived } = await setUp(t, {
    [WAREHOUSE]: ({ path }, response) => {
      if (path === "/headers") for (let at = 0; at < 90; at++) response.setHeader(`x-${at}`, "x".repeat(150));
      response.end(path === "/large" ? Buffer.alloc(260_000, "x") : answers[Number(path.slice(1))]);
    },
  });
  for (const [at, answer] of answers.entries()) assert.deepEqual((await call(FRONT, WAREHOUSE, { path: `/${at}` })).body, answer, `answer ${at}`);
  assert.equal((await call(FRONT, WAREHOUSE, { path: "/headers" })).headers["x-89"]?.length, 150);
  // More than the gateway keeps of what one machine says.
  const before = arrived[WAREHOUSE].length;
  const many = await Promise.all(Array.from({ length: 70 }, () => call(FRONT, WAREHOUSE, { path: "/large" })));
  const lost = many.filter(({ status }) => status === 502);
  assert.ok(lost.length > 0 && lost.length < 70, `${lost.length} were lost`);
  assert.match(String(lost[0]!.body), /keeps no more answers/);
  assert.equal(arrived[WAREHOUSE].length - before, 70, "each was asked once");
  assert.equal((await operate.ledger()).replies.length, 75);
});

test("whoever is root in one machine cannot stop another from hearing the rest", { skip }, async (t) => {
  let answer: (() => void) | undefined;
  const { call, hub, operate } = await setUp(t, { [FRONT]: (_, response) => void response.end("I still hear"), [WAREHOUSE]: (_, response) => void (answer = () => response.end("packed")) });
  const waits = call(FRONT, WAREHOUSE);
  await until("the program is called", () => answer);
  const [message] = (await operate.ledger()).messages;
  const good = { status: 200, headers: [["x-one", "1"]], body: "x", binary: false };
  for (const bad of [
    { binary: undefined }, { binary: true, body: "not base64" }, { body: "\ud800" }, { body: 7 }, { status: 99 }, { status: "200" }, { headers: [["x"]] }, { headers: "x" },
    { headers: [["x-one", "1\r\nset-cookie: theirs"]] }, { headers: [["x one", "1"]] }, { headers: [["x-one", "\u2028"]] },
  ]) assert.equal(await hub(WAREHOUSE, `/replies/${message!.id}`, { ...good, ...bad }), 400, JSON.stringify(bad));
  for (const bad of [null, [], "x"]) assert.equal(await hub(WAREHOUSE, `/replies/${message!.id}`, bad), 400);
  assert.equal(String((await call(FRONT, FRONT)).body), "I still hear");
  answer!();
  assert.equal(String((await waits).body), "packed");
});

test("a long history does not slow the gateway down much", { skip }, async (t) => {
  const { call } = await setUp(t);
  const took: number[] = [];
  for (let batch = 0; batch < 4; batch++) {
    const began = performance.now();
    await Promise.all(Array.from({ length: 50 }, async () => { for (let at = 0; at < 4; at++) assert.equal((await call(FRONT, WAREHOUSE)).status, 200); }));
    took.push(performance.now() - began);
  }
  console.log(`200 calls each: ${took.map((ms) => ms.toFixed(0)).join(", ")} ms`);
  // It was 1.4 s, 5.6 s, 14.7 s and 29.5 s when each call that waited had a question of its own open.
  assert.ok(took.at(-1)! < 10_000, took.join(" "));
});

for (const at of ["after-posted", "after-given", "after-replied"]) {
  test(`the gateway is killed ${at.replaceAll("-", " ")}: nothing is lost, and nothing arrives twice`, { skip }, async (t) => {
    const { call, operate, arrived, ended, up } = await setUp(t, { [WAREHOUSE]: (_, response) => void response.end("packed") }, at);
    const answer = call(FRONT, WAREHOUSE, { body: "pack it" });
    await ended();
    await up();
    const back = performance.now();
    assert.equal(String((await answer).body), "packed");
    assert.ok(performance.now() - back < 5_000, "it goes on as soon as the gateway is back, and not when a question has waited long enough");
    assert.equal(arrived[WAREHOUSE].length, 1);
    const { messages, replies } = await operate.ledger();
    assert.deepEqual([messages.length, replies.length], [1, 1]);
  });
}

test("the gateway is killed again and again while machines talk: nothing is lost, and nothing arrives twice", { skip }, async (t) => {
  const { call, operate, arrived, die, ended, up } = await setUp(t, { [WAREHOUSE]: async ({ body }, response) => (await soon(30), void response.end(`heard ${body}`)) });
  let over = false;
  const all = Promise.all(Array.from({ length: 5 }, async (_, line) => {
    for (let at = 0; at < 8; at++) assert.equal(String((await call(FRONT, WAREHOUSE, { body: `${line}-${at}` })).body), `heard ${line}-${at}`);
  })).finally(() => (over = true));
  let killed = 0;
  for (; !over && killed < 12; killed++) {
    await soon(150 + (killed * 37) % 120);
    die();
    await ended();
    await up();
  }
  const back = performance.now();
  await all;
  assert.ok(performance.now() - back < 10_000, "nobody waits for a question that lacks its call");
  assert.ok(killed > 3, `it was killed ${killed} times only`);
  assert.equal(new Set(arrived[WAREHOUSE].map(({ body }) => String(body))).size, 40);
  assert.equal(arrived[WAREHOUSE].length, 40, "each arrived once");
  assert.equal((await operate.ledger()).messages.length, 40);
});

test("what brings a guess waits for a save, and whoever waits for it does not hold the save up", { skip }, async (t) => {
  const { call, operate, save, arrived } = await setUp(t, {
    [WAREHOUSE]: async ({ path }, response) => void response.end(path === "/pay" ? `the bank says ${(await call(WAREHOUSE, SITE, { path: "/v1/charges", body: "{}" })).body}` : "packed"),
  });
  const saved = async (machine: string): Promise<number> => {
    await until(`${machine} is to be saved`, async () => (await operate.guesses()).save.includes(machine));
    const began = performance.now();
    await save(machine);
    return performance.now() - began;
  };
  // The warehouse is given a guess, and answers the front with it: the front is saved while its program waits.
  const first = call(FRONT, WAREHOUSE, { path: "/pay" });
  await saved("b");
  assert.ok((await saved("a")) < 1_500, "the waiting call kept the gate from closing");
  assert.match(String((await first).body), /^the bank says \{"status":"paid"\}/);
  assert.deepEqual((await operate.guesses()).save, []);
  // From here on both could know of it, and nothing more has to be saved for it.
  assert.equal(String((await call(FRONT, WAREHOUSE, { path: "/pack" })).body), "packed");
  assert.equal(arrived[WAREHOUSE].length, 2);

  const [pay] = (await operate.ledger()).effects;
  await operate.run({ do: "refuse", effect: pay!.id, reason: "not this one" });
  assert.deepEqual((await operate.guesses()).rewind.flatMap(({ machines }) => machines).sort(), ["a", "b"], "both could have heard of it");
});

test("nothing of a machine is written down while it is being saved, and it goes on afterwards", { skip }, async (t) => {
  let answer: (() => void) | undefined;
  const { call, operate, arrived } = await setUp(t, { [WAREHOUSE]: (_, response) => new Promise((done) => (answer = () => (response.end("packed"), done()))) });
  const first = call(FRONT, WAREHOUSE);
  await until("the program is called", () => answer);
  const closed = await operate.run({ do: "close-gate", machine: "b" });
  assert.ok(closed.event?.is === "gate-closed");
  answer!();
  const second = call(FRONT, WAREHOUSE);
  await soon(400);
  const during = await operate.ledger();
  assert.deepEqual([during.messages.length, during.replies.length, arrived[WAREHOUSE].length], [2, 0, 1], "the reply waits, and so does the next message");
  answer = undefined;
  await operate.run({ do: "seal", machine: "b", ticket: closed.event.ticket, point: "p" });
  assert.equal(String((await first).body), "packed");
  (await until("the second is called", () => answer))();
  assert.equal(String((await second).body), "packed");
});

test("the relay replays a durable answer after a crash before acknowledgment", { skip }, async (t) => {
  let finish: (() => void) | undefined;
  const { home, call, arrived, running, startRelay, die, ended, up } = await setUp(t, {
    [WAREHOUSE]: (_, response) => void (finish = () => response.end("packed")),
  });
  const result = call(FRONT, WAREHOUSE, { body: "pack once" });
  const reply = await until("called", () => finish);
  die();
  await ended();
  reply();
  const db = new DatabaseSync(join(home, "b.sqlite"), { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    await until("reply on disk", () => db.prepare("SELECT id FROM calls WHERE answer IS NOT NULL").get());
  } finally {
    db.close();
  }
  running[WAREHOUSE]!.kill("SIGKILL");
  await startRelay(WAREHOUSE);
  await up();
  assert.equal(String((await result).body), "packed");
  assert.equal(arrived[WAREHOUSE].length, 1);
  const acknowledged = new DatabaseSync(join(home, "b.sqlite"), { readOnly: true });
  try {
    acknowledged.exec("PRAGMA busy_timeout = 5000");
    await until("only the claim remains", () => acknowledged.prepare("SELECT id FROM calls WHERE answer IS NULL").get());
  } finally {
    acknowledged.close();
  }
});

test("an answer that the relay cannot write down is given all the same", { skip }, async (t) => {
  const all = await setUp(t, {
    // The program's own work takes away what the relay writes in, as a full disk would.
    [WAREHOUSE]: (_, response) => {
      const inbox = new DatabaseSync(join(all.home, "b.sqlite"));
      inbox.exec("PRAGMA busy_timeout = 5000; DROP TABLE calls");
      inbox.close();
      response.end("packed");
    },
  });
  const first = await all.call(FRONT, WAREHOUSE, { body: "pack this" });
  assert.equal(String(first.body), "packed", "the relay had the answer, and only could not write it down");
  assert.equal(first.status, 200);
  await until("it says so", () => /cannot record the answer to msg_\d+/.test(all.said[WAREHOUSE]!));

  // A call that cannot be written down before it is made is not made: after a restart nobody could tell that it was.
  const second = await all.call(FRONT, WAREHOUSE, { body: "and this" });
  assert.equal(second.status, 502);
  assert.match(String(second.body), /outcome unknown/);
  assert.equal(all.arrived[WAREHOUSE].length, 1, "the program was not asked");
});

test("a machine that was put back is found under the same name, and is given again what it lacks", { skip }, async (t) => {
  let hangs = true;
  const { call, operate, save, arrived, running, startRelay, become } = await setUp(t, { [WAREHOUSE]: (_, response) => void (hangs || response.end("packed")) });
  // The warehouse goes on from a guess of its own, and is then asked for something by a front that knows nothing of it.
  void call(WAREHOUSE, SITE, { path: "/v1/charges", body: "{}" }).catch(() => {});
  await until("it waits for a guess", async () => (await operate.guesses()).save.includes("b"));
  await save("b");
  const answer = call(FRONT, WAREHOUSE, { body: "pack it" });
  await until("the program is called", () => arrived[WAREHOUSE].length === 1);

  const [pay] = (await operate.ledger()).effects;
  await operate.run({ do: "refuse", effect: pay!.id, reason: "not this one" });
  const [back] = (await operate.guesses()).rewind;
  assert.deepEqual(back!.machines, ["b"], "the front could have heard of nothing");
  running[WAREHOUSE]!.kill("SIGKILL");
  hangs = false;
  await operate.run({ do: "undo", machine: "b", checkpoint: back!.checkpoint });
  await operate.run({ do: "bind", machine: "b2", checkpoint: back!.checkpoint, insteadOf: "b" });
  become(WAREHOUSE, "b2");
  await startRelay(WAREHOUSE);
  assert.equal(String((await answer).body), "packed", "the front waited, and never knew");
  assert.equal(arrived[WAREHOUSE].length, 2, "once for each of the two machines");
  assert.equal((await operate.ledger()).messages.length, 1);

  // A relay restart on the same disk must never repeat an ambiguous call.
  hangs = true;
  const another = call(FRONT, WAREHOUSE, { body: "and this" });
  await until("the program is called", () => arrived[WAREHOUSE].length === 3);
  running[WAREHOUSE]!.kill("SIGKILL");
  hangs = false;
  await startRelay(WAREHOUSE);
  const uncertain = await another;
  assert.equal(uncertain.status, 502);
  assert.match(String(uncertain.body), /outcome unknown/);
  assert.equal(arrived[WAREHOUSE].length, 3, "the ambiguous call was never repeated");
});

test("who waits for a machine that is removed hears so, and another one can take its name", { skip }, async (t) => {
  let hangs = true;
  const { call, operate, arrived, running, startRelay, become, die, ended, up } = await setUp(t, { [WAREHOUSE]: (_, response) => void (hangs || response.end("packed")) });
  const answer = call(FRONT, WAREHOUSE, { body: "pack it" });
  await until("the program is called", () => arrived[WAREHOUSE].length === 1);
  running[WAREHOUSE]!.kill("SIGKILL");
  await operate.run({ do: "forget", machine: "b" });
  const lost = await answer;
  assert.equal(lost.status, 502);
  assert.deepEqual(JSON.parse(String(lost.body)), { error: "gone", message: `${WAREHOUSE} was removed: outcome unknown, check before retrying` });
  const none = await call(FRONT, WAREHOUSE, { body: "and this" });
  assert.deepEqual([none.status, JSON.parse(String(none.body))], [502, { error: "gone", message: `${WAREHOUSE} was removed` }]);
  assert.equal((await operate.ledger()).messages.length, 1, "nobody was there to say it to");

  // The gateway remembers it.
  die();
  await ended();
  await up();
  assert.equal((await call(FRONT, WAREHOUSE, { body: "still?" })).status, 502);
  hangs = false;
  await operate.run({ do: "begin", machine: "c", name: WAREHOUSE });
  become(WAREHOUSE, "c");
  await startRelay(WAREHOUSE);
  assert.equal(String((await call(FRONT, WAREHOUSE, { body: "hello" })).body), "packed");
  assert.deepEqual(arrived[WAREHOUSE].map(({ body }) => String(body)), ["pack it", "hello"], "the new one is asked nothing that was for the old one");
});

test("a program that hangs up is owed nothing, and what it said is still heard", { skip }, async (t) => {
  let answer: (() => void) | undefined;
  const { call, operate, arrived } = await setUp(t, { [WAREHOUSE]: (_, response) => void (answer = () => response.end("packed")) });
  const hangUp = new AbortController();
  const gone = assert.rejects(call(FRONT, WAREHOUSE, { signal: hangUp.signal }));
  await until("the program is called", () => answer);
  hangUp.abort();
  await gone;
  answer!();
  await until("the reply is written down", async () => (await operate.ledger()).replies.length === 1);
  assert.equal(arrived[WAREHOUSE].length, 1);
  assert.deepEqual((await operate.guesses()).save, []);
});

test("only the relay speaks in a group, and only a name that the gateway was set up with can be taken", { skip }, async (t) => {
  const { operate, call } = await setUp(t, { [WAREHOUSE]: (_, response) => void response.end("x".repeat(300_000)) });
  await assert.rejects(operate.run({ do: "begin", machine: "c", name: "bank.internal" }), /not set up with a machine called bank.internal/);
  const large = await call(FRONT, WAREHOUSE);
  assert.equal(large.status, 502);
  assert.match(String(large.body), /an answer may have 262144 bytes/);
  assert.equal((await call(FRONT, WAREHOUSE, { body: "x".repeat(300_000) })).status, 413);
  // A program that asks its relay for what is the relay's own to ask would get what is meant for others in its machine.
  for (const host of [HUB, HUB.toUpperCase(), `${HUB}.`, `${HUB}:443`, ` ${HUB}`]) for (const path of ["/messages", "/replies/msg_1"])
    assert.equal((await call(WAREHOUSE, WAREHOUSE, { path, headers: { host, "x-undo-relay": "1" }, body: '{"has":[]}' })).status, 403, `${host} ${path}`);
  assert.equal((await call(WAREHOUSE, WAREHOUSE, { path: "/messages", headers: { host: [WAREHOUSE, HUB] }, body: '{"has":[]}' })).status, 400);
});
