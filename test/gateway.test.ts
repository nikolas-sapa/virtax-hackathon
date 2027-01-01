// The real gateway process with a real disk and a real receiver, killed with SIGKILL at each point that matters.
import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { type Server, createServer, request } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { type Effect, MOST } from "../src/ledger.ts";
import { CONNECTIONS, guarded, machinesDoor } from "../src/gateway.ts";
import { operator } from "../src/operator.ts";
import { Store } from "../src/store.ts";

/** The outside world: counts what arrives, by Idempotency-Key, and what it was asked with. */
async function receiver(t: TestContext, answer: () => number = () => 200, said: () => string = () => "ok", sse = false): Promise<{ url: string; arrived: Map<string, string[]>; with: Map<string, string[]> }> {
  const arrived = new Map<string, string[]>();
  const withWhat = new Map<string, string[]>();
  const server: Server = createServer(async (asked, response) => {
    let body = "";
    for await (const chunk of asked) body += String(chunk);
    const key = String(asked.headers["idempotency-key"]);
    arrived.set(key, [...(arrived.get(key) ?? []), body]);
    withWhat.set(key, [...(withWhat.get(key) ?? []), String(asked.headers["authorization"] ?? "")]);
    // An answer in pieces, as a model gives one, with a pause between the pieces.
    if (sse) {
      response.writeHead(answer(), { "content-type": "text/event-stream" });
      response.write("event: piece\n");
      await new Promise((done) => setTimeout(done, 60));
      response.write("data: one\n\n");
      await new Promise((done) => setTimeout(done, 60));
      response.write("data: two\n\n");
      return void response.end();
    }
    response.writeHead(answer()).end(said());
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, arrived, with: withWhat };
}

interface Gateway { process: ChildProcess; port: number; ended: Promise<unknown> }

async function setUp(t: TestContext, options: { idempotent?: boolean; answer?: () => number; said?: () => string; guess?: string; sse?: boolean } = {}) {
  const home = mkdtempSync(join(tmpdir(), "undo-"));
  const world = await receiver(t, options.answer, options.said, options.sse);
  const routes = JSON.stringify({
    pay: { url: world.url, idempotent: options.idempotent ?? false },
    // A site a person named to be asked at once: its route carries the token, as every route's credential does.
    "api.model.example": { url: world.url, token: "MODEL_TOKEN" },
    "api.payments.example": { url: world.url, ...(options.guess === undefined ? {} : { guess: options.guess, ignore: ["time"] }) },
  });
  const running: ChildProcess[] = [];
  t.after(() => {
    for (const child of running) child.kill("SIGKILL");
    rmSync(home, { recursive: true });
  });
  const start = async (crashAt = "", sites = ""): Promise<Gateway> => {
    const child = spawn(process.execPath, [join(import.meta.dirname, "gateway-process.ts"), home, routes, ...(sites ? ["", sites] : [])], { env: { ...process.env, UNDO_CRASH_AT: crashAt, MODEL_TOKEN: "test-model-key" }, stdio: ["ignore", "pipe", "inherit"] });
    running.push(child);
    const ended = new Promise((done) => child.once("exit", (_, signal) => done(signal)));
    const port = await new Promise<number>((done, failed) => {
      child.stdout!.once("data", (line) => done(Number(line)));
      child.once("exit", () => failed(new Error("the gateway ended before it listened")));
    });
    return { process: child, port, ended };
  };
  return { ...world, start, operate: operator(join(home, "operator.sock")), home };
}

/** Asks as a guest does. The test's whoIs takes the machine from a header. */
const ask = (gateway: Gateway, machine: string, key: string, body: unknown, more: Record<string, string> = {}): Promise<{ status: number; body: Record<string, string> }> =>
  new Promise((done, failed) => {
    const sent = request({ port: gateway.port, host: "127.0.0.1", path: "/effects/pay", method: "POST", headers: { "idempotency-key": key, "x-test-machine": machine, ...more } }, async (response) => {
      let text = "";
      for await (const chunk of response) text += String(chunk);
      done({ status: response.statusCode!, body: JSON.parse(text) as Record<string, string> });
    });
    sent.once("error", failed).end(typeof body === "string" ? body : JSON.stringify(body));
  });

type Operator = ReturnType<typeof operator>;
const close = async (operate: Operator, machine: string): Promise<string> => {
  const { event } = await operate.run({ do: "close-gate", machine });
  assert.ok(event?.is === "gate-closed");
  return event.ticket;
};
const seal = async (operate: Operator, machine: string): Promise<void> => void (await operate.run({ do: "seal", machine, ticket: await close(operate, machine), point: "p" }));

test("held, undone and committed", async (t) => {
  const { start, operate, arrived } = await setUp(t);
  const gateway = await start();
  await operate.run({ do: "begin", machine: "a" });
  const first = await ask(gateway, "a", "k1", { euros: 5 });
  assert.equal(first.status, 202);
  assert.equal(first.body["status"], "held");
  assert.deepEqual(await ask(gateway, "a", "k1", { euros: 5 }), first, "asking again is the same effect");
  assert.equal((await ask(gateway, "a", "k1", { euros: 6 })).status, 422);

  const ticket = await close(operate, "a");
  assert.equal((await ask(gateway, "a", "k2", { euros: 7 })).status, 503, "nothing is taken while a point is made");
  await operate.run({ do: "seal", machine: "a", ticket, point: "p1" });
  const second = await ask(gateway, "a", "k2", { euros: 7 });
  assert.equal(second.status, 202);
  assert.equal(arrived.size, 0, "nothing has left");

  const checkpoint = (await operate.ledger()).segments[0]!.id;
  await operate.run({ do: "undo", machine: "a", checkpoint });
  assert.equal((await ask(gateway, "a", "k3", { euros: 8 })).status, 503, "an undone machine is refused");
  await operate.run({ do: "bind", checkpoint, machine: "b" });

  await assert.rejects(operate.run({ do: "commit", checkpoint, manifest: "something else" }), /not what was reviewed/);
  await operate.run({ do: "commit", checkpoint, manifest: (await operate.checkpoint(checkpoint)).manifest });
  assert.deepEqual([...arrived], [[first.body["effect_id"], ['{"euros":5}']]], "only the effect before the checkpoint left");
});

test("a request that left before an undo is not quietly made again", async (t) => {
  const { start, operate, arrived } = await setUp(t);
  const gateway = await start();
  await operate.run({ do: "begin", machine: "a" });
  await seal(operate, "a");
  const paid = await ask(gateway, "a", "k1", { euros: 5 });
  await seal(operate, "a");
  const [before, after] = (await operate.ledger()).segments;
  await operate.run({ do: "commit", checkpoint: after!.id, manifest: (await operate.checkpoint(after!.id)).manifest });
  // Another branch from before the payment would be a second history to commit, and it would pay again.
  await assert.rejects(operate.run({ do: "bind", checkpoint: before!.id, machine: "fork" }), /was committed/);
  await operate.run({ do: "undo", machine: "a", checkpoint: before!.id });
  const { left } = await operate.undone("a", before!.id);
  assert.deepEqual(left.map((effect) => [effect.id, effect.state]), [[paid.body["effect_id"], "sent"]], "undo says what it cannot take back");

  await operate.run({ do: "bind", checkpoint: before!.id, machine: "b" });
  const again = await ask(gateway, "b", "other-key", { euros: 5 });
  assert.equal(again.status, 409);
  assert.equal(again.body["effect_id"], paid.body["effect_id"]);
  assert.equal((await ask(gateway, "b", "other-key", { euros: 5 }, { "undo-repeat": "yes" })).status, 202);
  assert.equal(arrived.size, 1);
});

test("the receiver gets the very text that was asked for", async (t) => {
  const { start, operate, arrived } = await setUp(t);
  const gateway = await start();
  await operate.run({ do: "begin", machine: "a" });
  const exact = '{ "account": 9007199254740993, "euros": 1.50 }';
  const { body } = await ask(gateway, "a", "k", exact);
  assert.equal((await ask(gateway, "a", "k", exact.replace("993", "992"))).status, 422, "another account is another request");
  await seal(operate, "a");
  const checkpoint = (await operate.ledger()).segments[0]!.id;
  await operate.run({ do: "commit", checkpoint, manifest: body["effect_id"]! });
  assert.deepEqual(arrived.get(body["effect_id"]!), [exact]);
});

test("a refusal after an attempt in doubt does not end the doubt", async (t) => {
  // The first attempt may have gone through: 500 says nothing. The 401 is about the second attempt only.
  const answers = [500, 401];
  const { start, operate } = await setUp(t, { idempotent: true, answer: () => answers.shift() ?? 401 });
  const gateway = await start();
  await operate.run({ do: "begin", machine: "a" });
  const { body } = await ask(gateway, "a", "k", { euros: 5 });
  await seal(operate, "a");
  await operate.run({ do: "commit", checkpoint: (await operate.ledger()).segments[0]!.id, manifest: body["effect_id"]! });
  assert.equal((await operate.ledger()).effects[0]!.state, "unknown");
});

test("one agent cannot fill the server's disk", async (t) => {
  const { start, operate } = await setUp(t);
  const gateway = await start();
  await operate.run({ do: "begin", machine: "a" });
  await operate.run({ do: "begin", machine: "b" });
  const big = JSON.stringify("x".repeat(200_000));
  let taken = 0;
  while ((await ask(gateway, "a", `k${taken}`, big)).status === 202) taken += 1;
  assert.equal(taken, Math.floor(MOST.characters / (big.length + 2)));
  assert.equal((await ask(gateway, "b", "k", {})).status, 202, "and another agent goes on");
});

test("one address cannot take every connection", async (t) => {
  const server = guarded((_, response) => void response.end("ok"));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  const idle = Array.from({ length: CONNECTIONS + 1 }, () => connect(port, "127.0.0.1").on("error", () => {}));
  t.after(() => (idle.forEach((socket) => socket.destroy()), server.close()));
  await new Promise((done) => idle[CONNECTIONS]!.once("close", done));
  assert.equal(idle.filter((socket) => !socket.destroyed).length, CONNECTIONS);
  const status = await new Promise((done, failed) => request({ port, host: "127.0.0.1", localAddress: "127.0.0.1" }, (response) => done(response.resume().statusCode)).once("error", () => done("refused")).once("timeout", failed).end());
  assert.equal(status, "refused");
  for (const socket of idle) socket.destroy();
  await new Promise((done) => setTimeout(done, 50));
  assert.equal(await new Promise((done, failed) => request({ port, host: "127.0.0.1" }, (response) => done(response.resume().statusCode)).once("error", failed).end()), 200, "it may come back once it has let go");
});

test("what a machine cannot do", async (t) => {
  const { start, operate } = await setUp(t);
  const gateway = await start();
  assert.equal((await ask(gateway, "stranger", "k", {})).status, 503);
  await operate.run({ do: "begin", machine: "a" });
  assert.equal((await ask(gateway, "a", "", {})).status, 400);
  assert.equal((await ask(gateway, "a", "k", "not json")).status, 400);
  for (const path of ["/run", "/ledger", "/effects/__proto__", "/effects/other", "http://169.254.169.254/"]) {
    const status = await new Promise((done) => request({ port: gateway.port, path, method: "POST", headers: { "x-test-machine": "a" } }, (response) => done(response.resume().statusCode)).end("{}"));
    assert.equal(status, 403, path);
  }
  await assert.rejects(operate.run({ do: "send", effect: "eff_1" }), /cannot send/);
});

// Killed at `at`, the gateway starts again on the same disk. What may the receiver have seen, and what does the ledger say?
const kills: { at: string; idempotent: boolean; attempts: number; state: Effect["state"] }[] = [
  { at: "after-commit", idempotent: false, attempts: 1, state: "sent" }, // approved is durable: it goes on by itself
  { at: "before-send", idempotent: false, attempts: 0, state: "unknown" }, // it cannot know, so it does not try again
  { at: "after-send", idempotent: false, attempts: 1, state: "unknown" },
  { at: "before-send", idempotent: true, attempts: 1, state: "sent" },
  { at: "after-send", idempotent: true, attempts: 2, state: "sent" }, // twice, with one key: the receiver does it once
];
for (const { at, idempotent, attempts, state } of kills) {
  test(`killed ${at}, with a receiver that is ${idempotent ? "" : "not "}idempotent`, { concurrency: true }, async (t) => {
    const { start, operate, arrived } = await setUp(t, { idempotent });
    const doomed = await start(at);
    await operate.run({ do: "begin", machine: "a" });
    const asked = await ask(doomed, "a", "k1", { euros: 5 });
    await seal(operate, "a");
    const checkpoint = (await operate.ledger()).segments[0]!.id;
    await assert.rejects(operate.run({ do: "commit", checkpoint, manifest: asked.body["effect_id"]! }));
    assert.equal(await doomed.ended, "SIGKILL");

    await start();
    for (let tries = 0; tries < 100 && (await operate.ledger()).effects[0]!.state !== state; tries++) await new Promise((done) => setTimeout(done, 20));
    const [effect] = (await operate.ledger()).effects;
    assert.equal(effect!.state, state);
    assert.equal(arrived.get(asked.body["effect_id"]!)?.length ?? 0, attempts);
    assert.ok(arrived.size <= 1, "never under two keys");
  });
}

test("killed after an effect is held and before the guest is told", async (t) => {
  const { start, operate } = await setUp(t);
  const doomed = await start("after-held");
  await operate.run({ do: "begin", machine: "a" });
  await assert.rejects(ask(doomed, "a", "k1", { euros: 5 }));
  await doomed.ended;
  const gateway = await start();
  assert.equal((await ask(gateway, "a", "k1", { euros: 5 })).status, 202);
  assert.equal((await operate.ledger()).effects.length, 1, "the retry is the same effect");
});

test("a refusal stops the ones after it", async (t) => {
  const answers = [400, 200];
  const { start, operate, arrived } = await setUp(t, { answer: () => answers.shift()! });
  const gateway = await start();
  await operate.run({ do: "begin", machine: "a" });
  await ask(gateway, "a", "k1", { euros: 1 });
  await ask(gateway, "a", "k2", { euros: 2 });
  await seal(operate, "a");
  const checkpoint = (await operate.ledger()).segments[0]!.id;
  await operate.run({ do: "commit", checkpoint, manifest: (await operate.checkpoint(checkpoint)).manifest });
  assert.deepEqual((await operate.ledger()).effects.map((effect) => effect.state), ["rejected", "approved"]);
  assert.equal(arrived.size, 1);
  await operate.run({ do: "pass", effect: (await operate.ledger()).effects[0]!.id });
  assert.deepEqual((await operate.ledger()).effects.map((effect) => effect.state), ["rejected", "sent"], "until a person lets them go on");
});

/** Asks as a program in the machine does, through a website's name: the relay holds the key. */
const siteAsk = (gateway: Gateway, machine: string, key: string | undefined, body = "{}", site = "api.payments.example", path = "/v1/charges"): Promise<{ status: number; text: string; undo: string | undefined }> =>
  new Promise((done, failed) => {
    const sent = request({ port: gateway.port, host: "127.0.0.1", path, method: "POST", headers: { host: site, ...(key === undefined ? {} : { "idempotency-key": key }), "x-test-machine": machine, "content-type": "application/json" } }, async (response) => {
      let text = "";
      for await (const chunk of response) text += String(chunk);
      done({ status: response.statusCode!, text, undo: response.headers["x-undo"] as string | undefined });
    });
    sent.once("error", failed).end(body);
  });
const soon = (): Promise<void> => new Promise((done) => setTimeout(done, 20));
const effectOf = async (operate: Operator, key: string): Promise<Effect> =>
  (await operate.ledger()).effects.find((effect) => effect.key === key)!;

test("the sender stops at a wrong guess whatever its status, even a 200, until the program has the truth", async (t) => {
  // The company says ok the first time (200, and not what was guessed) and paid after.
  const saids = ["ok", "paid", "paid"];
  const { start, operate, arrived } = await setUp(t, { guess: "paid", said: () => saids.shift() ?? "paid" });
  const gateway = await start("", "api.payments.example");
  await operate.run({ do: "begin", machine: "a" });
  const first = siteAsk(gateway, "a", "k1");
  const second = siteAsk(gateway, "a", "k2");
  while ((await operate.ledger()).effects.length < 2) await soon();
  await seal(operate, "a");
  assert.equal((await first).undo, "guess", "both were given the guess once the machine was saved");
  assert.equal((await second).undo, "guess");

  const checkpoint = (await operate.ledger()).segments[0]!.id;
  await operate.run({ do: "commit", checkpoint, manifest: (await operate.checkpoint(checkpoint)).manifest });
  while ((await effectOf(operate, "k1")).state !== "sent") await soon();
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(arrived.size, 1, "the company heard the first charge only");
  assert.equal((await effectOf(operate, "k1")).verdict, "wrong", "the true answer was not what was guessed, though it came with a 200");
  assert.equal((await effectOf(operate, "k2")).state, "approved", "and the one after it was not sent");

  // The machine is rewound to the checkpoint, and the copy asks again with the same keys.
  await operate.run({ do: "undo", machine: "a", checkpoint });
  await operate.run({ do: "bind", checkpoint, machine: "b" });
  const told = await siteAsk(gateway, "b", "k1");
  assert.equal(told.undo, "answer", "the copy's relay is given the true answer");
  assert.match(told.text, /"answer":"200 ok"/);
  assert.equal((await effectOf(operate, "k1")).told, true);

  // The second charge was asked for before the save, so on no guess at all: it goes out now, and nobody must ask.
  while ((await effectOf(operate, "k2")).state !== "sent") await soon();
  assert.equal(arrived.size, 2, "the company was asked once for each");
  assert.equal((await effectOf(operate, "k2")).verdict, "right", "and its true answer was what was guessed");
});

test("killed after a guessed request is taken and before the guess is served", async (t) => {
  const { start, operate } = await setUp(t, { guess: "paid" });
  const doomed = await start("after-asked", "api.payments.example");
  await operate.run({ do: "begin", machine: "a" });
  const taken = siteAsk(doomed, "a", "k1");
  const died = assert.rejects(taken, "the program's connection dies with the gateway");
  await doomed.ended;
  await died;
  const gateway = await start("", "api.payments.example");
  const again = siteAsk(gateway, "a", "k1");
  await new Promise((done) => setTimeout(done, 200));
  assert.equal((await operate.ledger()).effects.length, 1, "the retry is the same effect");
  await seal(operate, "a");
  assert.equal((await again).undo, "guess", "and it is given its guess, as if nothing had happened");
  const checkpoint = (await operate.ledger()).segments[0]!.id;
  await operate.run({ do: "commit", checkpoint, manifest: (await operate.checkpoint(checkpoint)).manifest });
  const told = await siteAsk(gateway, "a", "k1");
  assert.equal(told.undo, "answer", "the truth, which was kept whole");
  assert.match(told.text, /"answer":"200 ok"/);
  assert.equal((await effectOf(operate, "k1")).verdict, "wrong");
});

test("killed after the truth was told and before the program got it", async (t) => {
  const { start, operate } = await setUp(t, { guess: "paid" });
  const doomed = await start("after-told", "api.payments.example");
  await operate.run({ do: "begin", machine: "a" });
  const first = siteAsk(doomed, "a", "k1");
  await soon();
  await seal(operate, "a");
  const firstReply = await first;
  assert.equal(firstReply.undo, "guess", "the program was given the guess");
  const checkpoint = (await operate.ledger()).segments[0]!.id;
  await operate.run({ do: "commit", checkpoint, manifest: (await operate.checkpoint(checkpoint)).manifest });
  // The relay asks again with the same key. The gateway writes down that the program was told, and dies before it answers.
  const again = siteAsk(doomed, "a", "k1");
  await assert.rejects(again, "the program's connection dies with the gateway");
  await doomed.ended;
  const gateway = await start("", "api.payments.example");
  assert.equal((await effectOf(operate, "k1")).told, true, "the telling is on the disk");
  const told = await siteAsk(gateway, "a", "k1");
  assert.equal(told.undo, "answer", "the truth, asked again with the same key");
  assert.match(told.text, /"answer":"200 ok"/);
  assert.equal((await effectOf(operate, "k1")).told, true, "told once, and said again without harm");
});

test("killed after the made-up ids were written down and before the guess was served", async (t) => {
  const { start, operate } = await setUp(t, { guess: JSON.stringify({ status: "paid", id: "@id" }) });
  const doomed = await start("after-made", "api.payments.example");
  await operate.run({ do: "begin", machine: "a" });
  const taken = siteAsk(doomed, "a", "k1");
  const died = assert.rejects(taken, "the program's connection dies with the gateway");
  await soon();
  await seal(operate, "a");
  await died;
  await doomed.ended;
  const gateway = await start("", "api.payments.example");
  // The made-up ids are on the disk, so a crash cannot lose what the machine was given.
  const [effect] = (await operate.ledger()).effects;
  const madeUp = effect!.made?.[0] ?? "";
  assert.match(madeUp, /^undoid[0-9a-f]{32}$/, "long, random, and unlike anything else");
  // The same key asks again, and is given the very guess that was written down.
  const guess = await siteAsk(gateway, "a", "k1");
  assert.equal(guess.undo, "guess");
  assert.equal((JSON.parse(guess.text) as { id: string }).id, madeUp);
  const checkpoint = (await operate.ledger()).segments[0]!.id;
  await operate.run({ do: "commit", checkpoint, manifest: (await operate.checkpoint(checkpoint)).manifest });
  while ((await operate.ledger()).effects[0]!.state !== "sent") await soon();
  const told = await siteAsk(gateway, "a", "k1");
  assert.equal(told.undo, "answer", "the truth, which was kept whole");
});

test("an effect that holds a made-up id whose true one nobody knows does not go out", async (t) => {
  const answers = [500, 200]; // the charge is in doubt: nobody can tell what happened to it
  const { start, operate, arrived } = await setUp(t, { guess: JSON.stringify({ status: "paid", id: "@id" }), answer: () => answers.shift() ?? 200 });
  const gateway = await start("", "api.payments.example");
  await operate.run({ do: "begin", machine: "a" });
  const charge = siteAsk(gateway, "a", "k1");
  while ((await operate.ledger()).effects.length === 0) await soon();
  await seal(operate, "a");
  const given = await charge;
  const madeUp = JSON.parse(given.text).id as string;
  const checkpoint = (await operate.ledger()).segments[0]!.id;
  await operate.run({ do: "commit", checkpoint, manifest: (await operate.checkpoint(checkpoint)).manifest });
  while ((await operate.ledger()).effects[0]!.state !== "unknown") await soon();
  // The machine runs on, and a later request uses the id of the earlier payment.
  const refund = siteAsk(gateway, "a", "k2", JSON.stringify({ charge: madeUp }));
  while ((await operate.ledger()).effects.length < 2) await soon();
  await seal(operate, "a");
  await refund;
  const second = (await operate.ledger()).segments.findLast((segment) => segment.state === "sealed")!.id;
  await operate.run({ do: "commit", checkpoint: second, manifest: (await operate.checkpoint(second)).manifest });
  await soon();
  // Sending it would send the machine's fantasy: it waits until the true id is known, or a person decides.
  assert.equal((await operate.ledger()).effects[1]!.state, "approved", "held back, not sent");
  assert.equal(arrived.size, 1, "the payment company has heard only the charge, whose outcome nobody knows");
  // A person settles the charge by hand, with the true answer and the true id in the same places.
  await operate.run({ do: "settle", effect: (await operate.ledger()).effects[0]!.id, as: "sent", answer: `200 ${JSON.stringify({ status: "paid", id: "pay_true_9" })}`, truth: ["pay_true_9"] });
  while ((await operate.ledger()).effects[1]!.state !== "sent") await soon();
  // The gateway's own key for the receiver is the effect's id.
  const refundArrived = arrived.get((await operate.ledger()).effects[1]!.id)?.[0] ?? "";
  assert.match(refundArrived, /pay_true_9/, "the true id went out in its place");
  assert.doesNotMatch(refundArrived, /undoid/, "the made-up id never left");
});

test("two requests without a key never take each other's guess, and a person can always clear a wrong guess", async (t) => {
  // The company declines the bad card and pays the good one, with its true charge id.
  const answers = [JSON.stringify({ status: "declined" }), JSON.stringify({ status: "paid", charge: "ch_true_9" })];
  const { start, operate, arrived } = await setUp(t, { guess: JSON.stringify({ status: "paid", charge: "@id" }), said: () => answers.shift() ?? "{}" });
  const gateway = await start("", "api.payments.example");
  await operate.run({ do: "begin", machine: "a" });
  // Two ordinary programs ask at once, with no key between them: each is its own effect, and each is given a
  // guess of its own, never the other's.
  const one = siteAsk(gateway, "a", undefined, JSON.stringify({ card: "4000000000000002" }));
  const two = siteAsk(gateway, "a", undefined, JSON.stringify({ card: "4242424242424242" }));
  while ((await operate.ledger()).effects.length < 2) await soon();
await seal(operate, "a");
const oneGiven = JSON.parse((await one).text) as { charge?: string };
const twoGiven = JSON.parse((await two).text) as { charge?: string };
assert.match(oneGiven.charge ?? "", /^undoid[0-9a-f]{32}$/);
assert.match(twoGiven.charge ?? "", /^undoid[0-9a-f]{32}$/);
  assert.notEqual(oneGiven.charge, twoGiven.charge, "each program was given a guess of its own");
  // The person commits both. The bad card's charge is declined: a wrong guess stops the good one behind it.
  const checkpoint = (await operate.ledger()).segments[0]!.id;
  await operate.run({ do: "commit", checkpoint, manifest: (await operate.checkpoint(checkpoint)).manifest });
while ((await operate.ledger()).effects[0]!.state !== "sent") await soon();
assert.equal((await operate.ledger()).effects[0]!.verdict, "wrong", "the true answer was not what was guessed");
  await soon();
assert.equal(arrived.size, 1, "the good card's charge is stopped by the wrong guess before it");
  // A person who has seen to the program, or who accepts the loss, says so: the one behind goes on.
  await operate.run({ do: "told", effect: (await operate.ledger()).effects[0]!.id });
  while ((await operate.ledger()).effects[1]!.state !== "sent") await soon();
  assert.equal((await operate.ledger()).effects[1]!.verdict, "right", "the good card's true answer was what was guessed");
  assert.equal(arrived.size, 2, "the company was asked once for each card");
});

test("a person can settle by hand a truth the gateway could not place", async (t) => {
  // The guess puts the charge's id one level deeper than the true answer has it. The gateway cannot find the
  // true id in the answer, so nothing tells it what the made-up id stood for, and a later request that carries
  // the made-up id waits for ever. A person settles the charge by hand, naming the true ids in order.
  const answers = [500, 200]; // the charge is in doubt: nobody can tell what happened to it
  const { start, operate, arrived } = await setUp(t, {
    guess: JSON.stringify({ status: "paid", charge: { id: "@id" } }),
    answer: () => answers.shift() ?? 200,
    said: () => JSON.stringify({ status: "paid", id: "ch_true_9" }),
  });
  const gateway = await start("", "api.payments.example");
  await operate.run({ do: "begin", machine: "a" });
  const charge = siteAsk(gateway, "a", "k1");
  while ((await operate.ledger()).effects.length === 0) await soon();
  await seal(operate, "a");
  const madeUp = (JSON.parse((await charge).text) as { charge: { id: string } }).charge.id;
  const checkpoint = (await operate.ledger()).segments[0]!.id;
  await operate.run({ do: "commit", checkpoint, manifest: (await operate.checkpoint(checkpoint)).manifest });
  while ((await operate.ledger()).effects[0]!.state !== "unknown") await soon();
  assert.equal((await operate.ledger()).effects[0]!.truth, undefined, "the true id never landed: the answer does not fit the guess");

  // The machine runs on, and a later request carries the id the program was given.
  const refund = siteAsk(gateway, "a", "k2", JSON.stringify({ charge: madeUp }));
  while ((await operate.ledger()).effects.length < 2) await soon();
  await seal(operate, "a");
  await refund;
  const second = (await operate.ledger()).segments.findLast((segment) => segment.state === "sealed")!.id;
  await operate.run({ do: "commit", checkpoint: second, manifest: (await operate.checkpoint(second)).manifest });
  await soon();
  assert.equal((await operate.ledger()).effects[1]!.state, "approved", "held back: nobody knows what the made-up id stood for");

  // The ledger takes true ids only when they sit in the same places as the ones made up.
  await assert.rejects(operate.run({ do: "settle", effect: (await operate.ledger()).effects[0]!.id, as: "sent", answer: "settled by hand", truth: ["one", "two"] }), /same places/);

  // `undo settle EFFECT sent ch_true_9`: the true ids, in the same places as the ones made up.
  await operate.run({ do: "settle", effect: (await operate.ledger()).effects[0]!.id, as: "sent", answer: `200 ${JSON.stringify({ status: "paid", id: "ch_true_9" })}`, truth: ["ch_true_9"] });
  while ((await operate.ledger()).effects[1]!.state !== "sent") await soon();
  const refundArrived = arrived.get((await operate.ledger()).effects[1]!.id)?.[0] ?? "";
  assert.match(refundArrived, /ch_true_9/, "the true id went out in its place");
  assert.doesNotMatch(refundArrived, /undoid/, "the made-up id never left");
});

test("a settle that says nothing is refused, not crashed", async (t) => {
  const { start, operate } = await setUp(t, { guess: JSON.stringify({ status: "paid", id: "@id" }) });
  const gateway = await start("", "api.payments.example");
  await operate.run({ do: "begin", machine: "a" });
  const charge = siteAsk(gateway, "a", "k1");
  while ((await operate.ledger()).effects.length < 1) await soon();
  await seal(operate, "a");
  await charge;
  const id = (await effectOf(operate, "k1")).id;
  // An answer is how a settle says what came of it. One without it gets a refusal it can read, in the machine's own words.
  await assert.rejects(
    operate.run({ do: "settle", effect: id, as: "sent", answer: undefined } as unknown as Parameters<typeof operate.run>[0]),
    /answer/,
  );
});

test("a replay reaches the world under the key the request was born with", async (t) => {
  const { start, operate, arrived } = await setUp(t);
  const gateway = await start();
  await operate.run({ do: "begin", machine: "a" });
  await seal(operate, "a");
  const paid = await ask(gateway, "a", "k1", { euros: 5 });
  await seal(operate, "a");
  const [before, after] = (await operate.ledger()).segments;
  await operate.run({ do: "commit", checkpoint: after!.id, manifest: (await operate.checkpoint(after!.id)).manifest });
  await operate.run({ do: "undo", machine: "a", checkpoint: before!.id });
  await operate.run({ do: "bind", checkpoint: before!.id, machine: "b" });
  // The same request, acknowledged as a replay of the one that already left.
  const again = await ask(gateway, "b", "other-key", { euros: 5 }, { "undo-repeat": "yes" });
  assert.equal(again.status, 202);
  const replay = (await operate.ledger()).effects.find((effect) => effect.repeats === paid.body["effect_id"])!;
  assert.ok(replay, "the ledger says what the new effect repeats");

  // The replay goes out when its own history is committed: under the key the request was born with, so a
  // receiver that dedupes by key catches it as we catch our own.
  await seal(operate, "b");
  const branch = (await operate.ledger()).segments.findLast((segment) => segment.state === "sealed")!.id;
  await operate.run({ do: "commit", checkpoint: branch, manifest: (await operate.checkpoint(branch)).manifest });
  const stateOf = async (): Promise<string> => (await operate.ledger()).effects.find((effect) => effect.id === replay.id)!.state;
  while ((await stateOf()) !== "sent") await soon();
  assert.equal(arrived.size, 1, "one key, whatever tried how often");
  assert.deepEqual(arrived.get(paid.body["effect_id"]!), ['{"euros":5}', '{"euros":5}'], "the replay arrived under the key the request was born with");
});

test("a card that is declined with a status of its own no longer stops the ones after it, once the program knows", async (t) => {
  const answers = [402, 200];
  const { start, operate, arrived } = await setUp(t, { guess: "paid", answer: () => answers.shift() ?? 200, said: () => "paid" });
  const gateway = await start("", "api.payments.example");
  await operate.run({ do: "begin", machine: "a" });
  const first = siteAsk(gateway, "a", "k1");
  while ((await operate.ledger()).effects.length < 1) await soon();
  const second = siteAsk(gateway, "a", "k2");
  while ((await operate.ledger()).effects.length < 2) await soon();
  await seal(operate, "a");
  await Promise.all([first, second]);
  const checkpoint = (await operate.ledger()).segments[0]!.id;
  await operate.run({ do: "commit", checkpoint, manifest: (await operate.checkpoint(checkpoint)).manifest });
  assert.equal((await effectOf(operate, "k1")).state, "rejected");
  assert.equal((await effectOf(operate, "k1")).verdict, "wrong", "a refusal is never what was guessed, whatever it says");
  assert.equal(arrived.size, 1);
  assert.deepEqual((await operate.guesses()).rewind, [{ effect: (await effectOf(operate, "k1")).id, checkpoint, machines: ["a"] }]);

  await operate.run({ do: "undo", machine: "a", checkpoint });
  await operate.run({ do: "bind", checkpoint, machine: "b", insteadOf: "a" });
  assert.match((await siteAsk(gateway, "b", "k1")).text, /"answer":"402 paid"/);
  while ((await effectOf(operate, "k2")).state !== "sent") await soon();
  assert.equal((await effectOf(operate, "k1")).passed, undefined, "and no person had to say so");
  assert.deepEqual((await operate.guesses()).rewind, []);
});

test("a person who says that a guessed request was refused puts the program right too", async (t) => {
  const { start, operate, arrived } = await setUp(t, { guess: JSON.stringify({ status: "paid" }), answer: () => 500 });
  const gateway = await start("", "api.payments.example");
  await operate.run({ do: "begin", machine: "a" });
  const charge = siteAsk(gateway, "a", "k1");
  while ((await operate.ledger()).effects.length < 1) await soon();
  await seal(operate, "a");
  await charge;
  const parcel = siteAsk(gateway, "a", "k2");
  while ((await operate.ledger()).effects.length < 2) await soon();
  await seal(operate, "a");
  await parcel;
  const [checkpoint, later] = (await operate.ledger()).segments.map(({ id }) => id) as [string, string];
  await operate.run({ do: "commit", checkpoint: later, manifest: (await operate.checkpoint(later)).manifest });
  const { id } = await effectOf(operate, "k1");
  assert.equal((await effectOf(operate, "k1")).state, "unknown");
  // Nobody can tell yet, and what we wrote down about it is not an answer: whoever asks is told to wait.
  assert.deepEqual((await operate.guesses()).rewind, []);

  await operate.run({ do: "settle", effect: id, as: "rejected", answer: '402 {"status":"declined"}' });
  assert.deepEqual((await operate.guesses()).rewind, [{ effect: id, checkpoint, machines: ["a"] }]);
  await operate.run({ do: "pass", effect: id });
  await soon();
  assert.equal(arrived.size, 1, "passing over it does not let go what was asked for on the wrong guess");
  await operate.run({ do: "undo", machine: "a", checkpoint });
  await operate.run({ do: "bind", checkpoint, machine: "b", insteadOf: "a" });
  const told = JSON.parse((await siteAsk(gateway, "b", "k1")).text) as { answer: string };
  assert.equal(told.answer, '402 {"status":"declined"}');
  assert.equal((await effectOf(operate, "k2")).state, "discarded");
});

test("a person says no to one request, and the gateway is killed before anyone has heard it", async (t) => {
  const { start, operate, arrived } = await setUp(t, { guess: JSON.stringify({ status: "paid", id: "@id" }), said: () => '{"status":"paid","id":"pay_true_12345"}' });
  const doomed = await start("after-refuse", "api.payments.example");
  await operate.run({ do: "begin", machine: "a" });
  for (const [at, key] of ["before", "no", "after"].entries()) {
    const asked = siteAsk(doomed, "a", key);
    while ((await operate.ledger()).effects.length <= at) await soon();
    await seal(operate, "a");
    assert.equal((await asked).undo, "guess", "it goes on at once, whatever a person will say");
  }
  const [, moment, last] = (await operate.ledger()).segments.map(({ id }) => id) as [string, string, string];
  const { id } = await effectOf(operate, "no");
  const { manifest } = await operate.checkpoint(last);
  await assert.rejects(operate.run({ do: "refuse", effect: id, reason: " " }), /needs a reason/);
  await assert.rejects(operate.run({ do: "refuse", effect: id, reason: "Bruno has a voucher" }), "the gateway dies when it has written the no down");
  await doomed.ended;

  const gateway = await start("", "api.payments.example");
  assert.deepEqual((await operate.guesses()).rewind, [{ effect: id, checkpoint: moment, machines: ["a"], refused: true }], "the next one knows of it, and which machine must hear it");
  await assert.rejects(operate.run({ do: "commit", checkpoint: last, manifest }), /not what was reviewed/, "a commit that was reviewed before the no comes too late");
  await assert.rejects(operate.run({ do: "commit", checkpoint: last, manifest: (await operate.checkpoint(last)).manifest }), /its machine goes back first/, "and what was built on it cannot be committed at all");
  await assert.rejects(operate.run({ do: "told", effect: id }), /goes back by itself/, "nor can a person wave it through by saying that the program knows");
  await assert.rejects(operate.run({ do: "refuse", effect: id, reason: "again" }), /only what is still held/);
  await operate.run({ do: "undo", machine: "a", checkpoint: moment });
  await operate.run({ do: "bind", checkpoint: moment, machine: "b", insteadOf: "a" });
  const { status, answer } = JSON.parse((await siteAsk(gateway, "b", "no")).text) as { status: string; answer: string };
  assert.equal(status, "rejected");
  assert.match(answer, /^403 /);
  assert.deepEqual(JSON.parse(answer.slice(4)), { error: "refused", message: "a person said no to this request, and it was not done; do not ask for it again", reason: "Bruno has a voucher" });
  assert.deepEqual((await operate.guesses()).rewind, []);
  assert.equal((await effectOf(operate, "before")).state, "held", "what it asked for before that stays");
  assert.equal((await effectOf(operate, "after")).state, "discarded", "and what came after is gone");

  await operate.run({ do: "commit", checkpoint: moment, manifest: (await operate.checkpoint(moment)).manifest });
  while ((await effectOf(operate, "before")).state !== "sent") await soon();
  assert.equal(arrived.size, 1, "the bank has heard of one request, and never of the other two");
  await assert.rejects(operate.run({ do: "refuse", effect: (await effectOf(operate, "before")).id, reason: "too late" }), /is sent: only what is still held/);
});

test("a no that counts always answers the very same request at once, until a person takes it back", async (t) => {
  const { start, operate, arrived } = await setUp(t, { guess: JSON.stringify({ status: "paid" }), said: () => '{"status":"paid"}' });
  const first = await start("", "api.payments.example");
  await operate.run({ do: "begin", machine: "a" });
  await seal(operate, "a");
  const [before] = (await operate.ledger()).segments.map(({ id }) => id) as [string];
  const guessed = async (gateway: Gateway, machine: string, key: string, body: string): Promise<string | undefined> => {
    const { length } = (await operate.ledger()).effects;
    const asked = siteAsk(gateway, machine, key, body);
    while ((await operate.ledger()).effects.length === length) await soon();
    await seal(operate, machine);
    return (await asked).undo;
  };
  assert.equal(await guessed(first, "a", "once", '{"euros":1}'), "guess");
  assert.equal(await guessed(first, "a", "always", '{"euros":2}'), "guess");
  const once = await effectOf(operate, "once"), always = await effectOf(operate, "always");
  await assert.rejects(operate.run({ do: "allow", effect: once.id }), /always refused/, "there is nothing to take back yet");
  await operate.run({ do: "refuse", effect: once.id, reason: "not now" });
  await operate.run({ do: "refuse", effect: always.id, reason: "Bruno has a voucher", always: true });
  // The machine goes back to before both, and knows of neither. The gateway is killed too: the no is on its disk.
  await operate.run({ do: "undo", machine: "a", checkpoint: before });
  await operate.run({ do: "bind", checkpoint: before, machine: "b", insteadOf: "a" });
  first.process.kill("SIGKILL");
  await first.ended;
  const gateway = await start("", "api.payments.example");

  const again = await siteAsk(gateway, "b", "k1", '{"euros":2}');
  assert.equal(again.undo, "answer", "no guess, and no save to wait for");
  assert.match((JSON.parse(again.text) as { answer: string }).answer, /^403 .*do not ask for it again.*Bruno has a voucher/);
  assert.deepEqual(await operate.guesses(), { save: [], rewind: [], finish: [{ machine: "b", insteadOf: "a" }], gated: [] }, "and nothing goes back");
  const known = await effectOf(operate, "k1");
  assert.deepEqual([known.state, known.no, known.guess], ["rejected", always.id, undefined], "the person is not told of a guess that nobody was given");
  assert.equal(await guessed(gateway, "b", "k2", '{"euros":3}'), "guess", "another amount is another request");
  assert.equal(await guessed(gateway, "b", "k3", '{"euros":1}'), "guess", "and a no without always was to that one request");
  assert.equal((await effectOf(operate, "k3")).no, once.id, "but the person is told of it");

  await operate.run({ do: "allow", effect: known.id });
  assert.equal(await guessed(gateway, "b", "k4", '{"euros":2}'), "guess", "now a person decides again");
  const { segment } = await effectOf(operate, "k4");
  const { releases, manifest, refusedAgain } = await operate.checkpoint(segment);
  assert.deepEqual(releases.map(({ key }) => key), ["k2", "k3", "k4"]);
  assert.deepEqual(refusedAgain.map(({ key }) => key), ["k1"]);
  await operate.run({ do: "commit", checkpoint: segment, manifest });
  while ((await effectOf(operate, "k4")).state !== "sent") await soon();
  assert.equal(arrived.size, 3, "what was refused holds nothing else up, and never left");
});

test("a no that counts always is also said to the same request in a copy, where it was held already", async (t) => {
  const { start, operate } = await setUp(t, { guess: JSON.stringify({ status: "paid" }) });
  const gateway = await start("", "api.payments.example");
  await operate.run({ do: "begin", machine: "a" });
  await seal(operate, "a");
  const [before] = (await operate.ledger()).segments.map(({ id }) => id) as [string];
  await operate.run({ do: "bind", checkpoint: before, machine: "b" });
  const went = siteAsk(gateway, "a", "k1");
  while ((await operate.ledger()).effects.length < 1) await soon();
  await seal(operate, "a");
  assert.equal((await went).undo, "guess");
  const waits = siteAsk(gateway, "b", "k2");
  while ((await operate.ledger()).effects.length < 2) await soon();
  await operate.run({ do: "refuse", effect: (await effectOf(operate, "k1")).id, reason: "a voucher", always: true });
  assert.match((await waits).text, /a voucher/, "its program still waited, and has its answer");
  assert.deepEqual((await operate.guesses()).rewind.map(({ machines }) => machines), [["a"]], "and only the one that went on goes back");
});

test("a no to a request whose program still waits is its answer at once, and nothing goes back", async (t) => {
  const { start, operate } = await setUp(t, { guess: JSON.stringify({ status: "paid" }) });
  const gateway = await start("", "api.payments.example");
  await operate.run({ do: "begin", machine: "a" });
  const asked = siteAsk(gateway, "a", "k1");
  while ((await operate.ledger()).effects.length < 1) await soon();
  await operate.run({ do: "refuse", effect: (await effectOf(operate, "k1")).id, reason: "not today" });
  const answered = await asked;
  assert.equal(answered.undo, "answer");
  assert.match(answered.text, /not today/);
  assert.deepEqual((await operate.guesses()).save, [], "nobody waits for a save any more");
  await seal(operate, "a");
  assert.deepEqual((await operate.guesses()).rewind, []);
});

test("what a person refuses twice themselves is not said to have been refused by itself", async (t) => {
  const { start, operate } = await setUp(t, { guess: JSON.stringify({ status: "paid" }) });
  const gateway = await start("", "api.payments.example");
  await operate.run({ do: "begin", machine: "a" });
  for (const [at, key] of ["k1", "k2"].entries()) {
    const asked = siteAsk(gateway, "a", key);
    while ((await operate.ledger()).effects.length <= at) await soon();
    if (key === "k2") assert.equal((await effectOf(operate, key)).no, (await effectOf(operate, "k1")).id);
    await operate.run({ do: "refuse", effect: (await effectOf(operate, key)).id, reason: "not today" });
    await asked;
  }
  assert.deepEqual((await operate.checkpoint((await effectOf(operate, "k2")).segment)).refusedAgain, []);
});

test("a no to a request whose program has given up does not hold up what the machine asks for later", async (t) => {
  const { start, operate, arrived } = await setUp(t, { guess: JSON.stringify({ status: "paid" }), said: () => '{"status":"paid"}' });
  const gateway = await start("", "api.payments.example");
  await operate.run({ do: "begin", machine: "a" });
  // It asks, and hangs up before the machine is saved. Nobody will ever ask for this again.
  await new Promise<void>((done) => {
    const sent = request({ port: gateway.port, host: "127.0.0.1", path: "/", method: "POST", headers: { host: "api.payments.example", "idempotency-key": "gone", "x-test-machine": "a" } });
    sent.once("error", () => done()).end("{}");
    void (async () => { while ((await operate.ledger()).effects.length < 1) await soon(); sent.destroy(); })();
  });
  await operate.run({ do: "refuse", effect: (await effectOf(operate, "gone")).id, reason: "no" });
  await seal(operate, "a");
  const [moment] = (await operate.ledger()).segments.map(({ id }) => id) as [string];
  await operate.run({ do: "undo", machine: "a", checkpoint: moment });
  await operate.run({ do: "bind", checkpoint: moment, machine: "b", insteadOf: "a" });
  const later = siteAsk(gateway, "b", "later");
  while ((await operate.ledger()).effects.length < 2) await soon();
  await seal(operate, "b");
  await later;
  const checkpoint = (await effectOf(operate, "later")).segment;
  await operate.run({ do: "commit", checkpoint, manifest: (await operate.checkpoint(checkpoint)).manifest });
  for (let tries = 0; tries < 100 && arrived.size < 1; tries++) await soon();
  assert.equal((await effectOf(operate, "later")).state, "sent");
  assert.deepEqual([...arrived.keys()].length, 1);
});

test("nobody can say no to a request whose program would never hear it", async (t) => {
  const { start, operate } = await setUp(t);
  const gateway = await start();
  await operate.run({ do: "begin", machine: "a" });
  const { body } = await ask(gateway, "a", "k", {});
  await assert.rejects(operate.run({ do: "refuse", effect: body["effect_id"]!, reason: "no" }), /was not given a guess/);
  assert.equal((await operate.ledger()).effects[0]!.state, "held");
});

test("a copy that waits while a request is in doubt is told to wait, and then something that a program can read", async (t) => {
  const { start, operate } = await setUp(t, { guess: JSON.stringify({ status: "paid", id: "@id" }), answer: () => 500 });
  const gateway = await start("", "api.payments.example");
  await operate.run({ do: "begin", machine: "a" });
  const charge = siteAsk(gateway, "a", "k1");
  while ((await operate.ledger()).effects.length < 1) await soon();
  await seal(operate, "a");
  const given = (await charge).text.trim();
  const checkpoint = (await operate.ledger()).segments[0]!.id;
  await operate.run({ do: "bind", checkpoint, machine: "copy" });
  await operate.run({ do: "commit", checkpoint, manifest: (await operate.checkpoint(checkpoint)).manifest });
  assert.equal((await effectOf(operate, "k1")).state, "unknown");
  assert.equal((await siteAsk(gateway, "copy", "k1")).undo, "held");
  await operate.run({ do: "settle", effect: (await effectOf(operate, "k1")).id, as: "sent", answer: "settled by hand" });
  const told = await siteAsk(gateway, "copy", "k1");
  assert.equal(told.undo, "answer");
  assert.equal((JSON.parse(told.text) as { answer: string }).answer, `200 ${given}`, "it went through, so it is what was guessed");
});

test("a fork's copied memory cannot speak for the machine it was forked from", async (t) => {
  const { start, operate } = await setUp(t);
  const gateway = await start();
  await operate.run({ do: "begin", machine: "a" });
  const source = await ask(gateway, "a", "k1", { euros: 5 });
  await seal(operate, "a");
  // What `undo fork` does: another machine, bound where the source was sealed.
  const checkpoint = (await operate.ledger()).segments[0]!.id;
  await operate.run({ do: "bind", checkpoint, machine: "fork" });
  // The fork's memory holds the source's key. To ask the very same thing again is the source's effect still.
  const same = await ask(gateway, "fork", "k1", { euros: 5 });
  assert.equal(same.body["effect_id"], source.body["effect_id"]);
  // But what the fork asks of its own is the fork's, and the source's undo does not take it.
  const mine = await ask(gateway, "fork", "k2", { euros: 6 });
  assert.notEqual(mine.body["effect_id"], source.body["effect_id"]);
  await operate.run({ do: "undo", machine: "a", checkpoint });
  const kept = (await operate.ledger()).effects.find(({ id }) => id === mine.body["effect_id"])!;
  assert.equal(kept.machine, "fork");
  assert.equal(kept.state, "held");
});

test("a person who names a true id that cannot stand in for ours puts the machine back, and leaves nothing stuck", async (t) => {
  const { start, operate, arrived } = await setUp(t, { guess: JSON.stringify({ status: "paid", id: "@id" }), answer: () => 500 });
  const gateway = await start("", "api.payments.example");
  await operate.run({ do: "begin", machine: "a" });
  const charge = siteAsk(gateway, "a", "k1");
  while ((await operate.ledger()).effects.length === 0) await soon();
  await seal(operate, "a");
  const madeUp = (JSON.parse((await charge).text) as { id: string }).id;
  void siteAsk(gateway, "a", "k2", JSON.stringify({ charge: madeUp })).catch(() => {});
  while ((await operate.ledger()).effects.length < 2) await soon();
  await seal(operate, "a");
  const [first, second] = (await operate.ledger()).segments.map(({ id }) => id) as [string, string];
  await operate.run({ do: "commit", checkpoint: second, manifest: (await operate.checkpoint(second)).manifest }).catch(() => {});
  while ((await operate.ledger()).effects[0]!.state !== "unknown") await soon();
  const effect = (await operate.ledger()).effects[0]!.id;

  // `undo settle EFFECT sent 7`
  await operate.run({ do: "settle", effect, as: "sent", answer: "settled by hand", truth: ["7"] });
  assert.equal((await operate.ledger()).effects[0]!.verdict, "wrong");
  assert.deepEqual((await operate.guesses()).rewind.map(({ checkpoint, machines }) => [checkpoint, machines]), [[first, ["a"]]], "the watcher is asked to put the machine back");
  await operate.run({ do: "undo", machine: "a", checkpoint: first });
  await operate.run({ do: "bind", checkpoint: first, machine: "b", insteadOf: "a" });
  assert.equal((JSON.parse((await siteAsk(gateway, "b", "k1")).text) as { answer: string }).answer, '200 {"status":"paid","id":"7"}');
  assert.equal(arrived.get((await operate.ledger()).effects[1]!.id), undefined, "what was asked for with our id never left");
  assert.deepEqual((await operate.guesses()).rewind, []);
});

// --- A site that a person named to be asked at once (#78): the request leaves, the true answer comes back. ---

/** Asks the model site, and keeps every piece of the answer as it arrives, with the kind of the answer. */
const streamAsk = (gateway: Gateway, machine: string, key: string, body = "{}", site = "api.model.example"): Promise<{ status: number; type: string | undefined; pieces: string[]; text: string }> =>
  new Promise((done, failed) => {
    const sent = request({ port: gateway.port, host: "127.0.0.1", path: "/v1/messages", method: "POST", headers: { host: site, "idempotency-key": key, "x-test-machine": machine, "content-type": "application/json" } }, (response) => {
      const pieces: string[] = [];
      response.setEncoding("utf8");
      response.on("data", (piece: string) => pieces.push(piece));
      response.once("end", () => done({ status: response.statusCode!, type: response.headers["content-type"], pieces, text: pieces.join("") }));
    });
    sent.once("error", failed).end(body);
  });

test("a site named for it is asked at once, and a site that is not named is still held", async (t) => {
  const { start, operate, arrived } = await setUp(t);
  const gateway = await start("", "api.model.example:POST,api.payments.example");
  await operate.run({ do: "begin", machine: "a" });
  const answer = await siteAsk(gateway, "a", "m1", JSON.stringify({ model: "claude-haiku-5-5" }), "api.model.example", "/v1/messages");
  assert.equal(answer.status, 200, "the true answer came back at once, not a 202");
  assert.equal(answer.text.trim(), "ok");
  assert.equal(answer.undo, undefined, "no guess was served: this is the true answer");
  assert.equal(arrived.size, 1, "the site was asked at once");
  const effect = (await operate.ledger()).effects.find(({ key }) => key === "m1")!;
  assert.equal(effect.state, "sent");
  assert.equal(effect.atOnce, true);
  assert.equal(effect.answer, "200 ok");

  // A method the person did not name is held, as ever, even at the site that was named.
  const kept = await new Promise((done, failed) => {
    const sent = request({ port: gateway.port, host: "127.0.0.1", path: "/v1/other", method: "DELETE", headers: { host: "api.model.example", "idempotency-key": "m2", "x-test-machine": "a", "content-type": "application/json", "content-length": 2 } }, (response) => done(response.resume().statusCode));
    sent.once("error", failed).end("{}");
  });
  assert.equal(kept, 202, "DELETE is not POST: it is held");
  assert.equal(arrived.size, 1, "and it did not leave");
  const held = (await operate.ledger()).effects.find(({ key }) => key === "m2")!;
  assert.equal(held.state, "held");
  assert.equal(held.atOnce, undefined);

  const named = await new Promise((done, failed) => {
    const sent = request({ port: gateway.port, host: "127.0.0.1", path: "/v1/models", method: "GET", headers: { host: "api.model.example", "x-test-machine": "a" } }, (response) => done(response.resume().statusCode));
    sent.once("error", failed).end();
  });
  assert.equal(named, 403, "a GET changes nothing, so it is not let through, named site or not");
});

test("the model's key is never in the machine, and the program's own never reaches the site", async (t) => {
  const { start, operate, arrived, with: withWhat } = await setUp(t);
  const gateway = await start("", "api.model.example:POST");
  await operate.run({ do: "begin", machine: "a" });
  // The program brings a credential of its own, as a machine that was given one by mistake would: it is named
  // in the audit and goes no further. The site is asked with the gateway's token, which only the gateway has.
  const answer = await new Promise<{ status: number; text: string }>((done, failed) => {
    const sent = request({ port: gateway.port, host: "127.0.0.1", path: "/v1/messages", method: "POST", headers: { host: "api.model.example", "idempotency-key": "m1", "x-test-machine": "a", "content-type": "application/json", authorization: "Bearer sk-machine-junk" } }, async (response) => {
      let text = "";
      for await (const chunk of response) text += String(chunk);
      done({ status: response.statusCode!, text });
    });
    sent.once("error", failed).end("{}");
  });
  assert.equal(answer.status, 200);
  const effect = (await operate.ledger()).effects.find(({ key }) => key === "m1")!;
  const [authorization] = withWhat.get(effect.id)!;
  assert.equal(authorization, "Bearer test-model-key", "the site was asked with the gateway's own token");
  assert.doesNotMatch(answer.text, /test-model-key/, "the machine never sees the key");
  assert.deepEqual(effect.web!.without, ["authorization"], "what the program brought of its own is named, and goes no further");
  await seal(operate, "a");
  const checkpoint = (await operate.ledger()).segments[0]!.id;
  await operate.run({ do: "commit", checkpoint, manifest: (await operate.checkpoint(checkpoint)).manifest });
  assert.equal(arrived.size, 1, "and committing sends nothing again: it left when it was asked");
});

test("a gateway killed after the request was written down and before it left: everything else is still held, and the audit is not lost", async (t) => {
  const { start, operate, arrived } = await setUp(t);
  const doomed = await start("after-asked-once", "api.model.example:POST");
  await operate.run({ do: "begin", machine: "a" });
  const dying = siteAsk(doomed, "a", "m1", "{}", "api.model.example", "/v1/messages");
  await assert.rejects(dying, "the program's connection dies with the gateway");
  await doomed.ended;
  assert.equal(arrived.size, 0, "the question never left");

  const gateway = await start("", "api.model.example:POST");
  const held = await ask(gateway, "a", "p1", { euros: 5 });
  assert.equal(held.status, 202, "everything that is not named for this is held as before");
  assert.equal(arrived.size, 0);
  // What was written down is on the disk: the audit, not the question.
  const effect = (await operate.ledger()).effects.find(({ key }) => key === "m1")!;
  assert.equal(effect.state, "approved", "written down, never sent");
  assert.equal(effect.atOnce, true);
  const checkpoint = (await operate.ledger()).segments[0]!.id;
  assert.deepEqual((await operate.checkpoint(checkpoint)).asked.map(({ id, state }) => [id, state]), [[effect.id, "approved"]], "undo review already shows it");

  // Whoever asks again with the same key completes it: it never left, so this is not asking twice.
  const again = await siteAsk(gateway, "a", "m1", "{}", "api.model.example", "/v1/messages");
  assert.equal(again.status, 200);
  assert.equal((await operate.ledger()).effects.find(({ key }) => key === "m1")!.state, "sent");
  assert.equal(arrived.size, 1, "the site was asked once");
});

test("the count from undo review matches what was sent, and to where", async (t) => {
  const { start, operate, arrived, home } = await setUp(t);
  const gateway = await start("", "api.model.example:POST");
  await operate.run({ do: "begin", machine: "a" });
  await siteAsk(gateway, "a", "m1", JSON.stringify({ one: 1 }), "api.model.example", "/v1/messages");
  await siteAsk(gateway, "a", "m2", JSON.stringify({ two: 2 }), "api.model.example", "/v1/messages");
  await seal(operate, "a");
  const checkpoint = (await operate.ledger()).segments[0]!.id;
  const { asked } = await operate.checkpoint(checkpoint);
  assert.equal(asked.length, 2, "two were asked at once");
  assert.deepEqual([...new Set(asked.map(({ route }) => route))], ["api.model.example"], "and the review says to where");
  assert.equal(arrived.size, 2, "the count matches what the site received");
  assert.deepEqual(asked.map(({ state }) => state), ["sent", "sent"]);
  assert.equal((await operate.checkpoint(checkpoint)).releases.length, 0, "and none of it waits for a commit");

  // What the person sees, in the words of the command line.
  const review = spawnSync(process.execPath, [join(import.meta.dirname, "../src/cli.ts"), "review", checkpoint], { env: { PATH: process.env["PATH"], UNDO_SOCKET: join(home, "operator.sock") }, encoding: "utf8" });
  assert.equal(review.status, 0, review.stderr);
  assert.match(review.stdout, /ASKED AT ONCE, the site was named for this: 2 to api\.model\.example/, "how many went out, and to where");
  assert.match(review.stdout, /asked at once/, "each of them, in full");
});

test("an answer that comes in pieces reaches the program in pieces, and the ledger keeps it whole", async (t) => {
  const { start, operate, arrived } = await setUp(t, { sse: true });
  const gateway = await start("", "api.model.example:POST");
  await operate.run({ do: "begin", machine: "a" });
  const answer = await streamAsk(gateway, "a", "m1", JSON.stringify({ stream: true }));
  assert.equal(answer.status, 200);
  assert.equal(answer.type, "text/event-stream", "the answer's own kind is the program's");
  assert.deepEqual(answer.pieces, ["event: piece\n", "data: one\n\n", "data: two\n\n"], "each piece as it came, not one at the end");
  const effect = (await operate.ledger()).effects.find(({ key }) => key === "m1")!;
  assert.equal(effect.state, "sent");
  assert.equal(effect.answer, "200 event: piece\ndata: one\n\ndata: two\n\n", "put together again, for the audit");
  assert.equal(arrived.size, 1);
});

test("what left at once is named by the undo of the branch that asked for it", async (t) => {
  const { start, operate, arrived } = await setUp(t);
  const gateway = await start("", "api.model.example:POST");
  await operate.run({ do: "begin", machine: "a" });
  await seal(operate, "a");
  const answer = await siteAsk(gateway, "a", "m1", "{}", "api.model.example", "/v1/messages");
  assert.equal(answer.status, 200);
  const held = await ask(gateway, "a", "p1", { euros: 5 });
  assert.equal(held.status, 202);
  await seal(operate, "a");
  const [before] = (await operate.ledger()).segments.filter(({ state }) => state === "sealed").map(({ id }) => id);
  await operate.run({ do: "undo", machine: "a", checkpoint: before! });
  const { left } = await operate.undone("a", before!);
  assert.deepEqual(left.map(({ key, state }) => [key, state]), [["m1", "sent"]], "the question that left at once is named, though the branch is gone");
  const effect = (await operate.ledger()).effects.find(({ key }) => key === "m1")!;
  assert.equal(effect.state, "sent", "the audit survives the undo");
  assert.equal((await operate.ledger()).effects.find(({ key }) => key === "p1")!.state, "discarded", "what was only held did not leave, and is gone");
  assert.equal(arrived.size, 1);
  // `undo review` of a checkpoint names what was asked on it and before it; what was asked after it, on a
  // branch that is gone, the undo itself names, as the deepEqual above says. The ledger forgets neither.
});

// The only call to virtax that the gateway makes while it works. The controller's are broken in the every-call tests.
test("while virtax does not say which machine asks, nothing is taken, and asking again is taken once", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "undo-"));
  const store = new Store(join(home, "ledger.db"));
  store.run({ do: "begin", machine: "a" });
  let whoIs: () => Promise<string | undefined> = async () => "a";
  const server = createServer(machinesDoor(store, { pay: { url: "http://127.0.0.1:9/" } } as never, () => whoIs()));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
    store.close();
    rmSync(home, { recursive: true });
  });
  const ask = async (): Promise<number> =>
    (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/effects/pay`, { method: "POST", headers: { "idempotency-key": "k" }, body: "{}", signal: AbortSignal.timeout(300) })).status;

  whoIs = async () => { throw new Error("virtax is not there"); };
  assert.equal(await ask(), 500, "refused, or its answer lost");
  whoIs = async () => undefined;
  assert.equal(await ask(), 503, "it knows no such machine");
  whoIs = () => new Promise(() => undefined);
  await assert.rejects(ask(), /timeout/, "no answer: the program gives up by itself");
  assert.equal(store.ledger.effects.size, 0, "nothing was taken from anybody");
  whoIs = async () => "a";
  assert.deepEqual([await ask(), await ask()], [202, 202]);
  assert.equal(store.ledger.effects.size, 1, "and then once");
});
