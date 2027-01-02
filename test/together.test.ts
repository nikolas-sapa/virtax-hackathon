// Several machines go back together: the real watcher, controller and ledger, against virtax's own in-memory control plane.
// The watcher is killed at each of its steps, and answers of the gateway are lost, for each of the machines in turn. What the
// programs remember is not here, but in test/group.test.ts, and in the kill-tests on a real virtax.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type TestContext, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { type Machine, connect } from "virtax";
import { control } from "virtax/testing";
import { Controller } from "../src/controller.ts";
import { operatorsDoor } from "../src/gateway.ts";
import { dependsOn, manifestOf, nextToSend, path, toGive } from "../src/ledger.ts";
import { type Operator, operator } from "../src/operator.ts";
import { type Routes, Sender } from "../src/sender.ts";
import { Store } from "../src/store.ts";
import { word } from "../src/show.ts";
import { Watcher } from "../src/watcher.ts";

const NAMES = ["front.internal", "warehouse.internal", "books.internal", "counter.internal"] as const;
const [FRONT, WAREHOUSE, BOOKS, COUNTER] = NAMES;
type Name = (typeof NAMES)[number];

const never = new Promise<never>(() => undefined);
/** What a process holds. Once it is killed nothing that it does has any effect, and nothing answers it. */
function held<Thing extends object>(thing: Thing, life: { over: boolean }): Thing {
  return new Proxy(thing, {
    get: (_, name) => {
      const value: unknown = Reflect.get(thing, name, thing);
      if (typeof value === "function") return (...given: unknown[]): unknown => (life.over ? never : (value as (...given: unknown[]) => unknown).apply(thing, given));
      return typeof value === "object" && value !== null ? held(value, life) : value;
    },
  });
}

/** `kill`: the step of the watcher that it is killed at, and at which time that it gets there.
 *  `lose`: the command that the gateway writes down and then dies, before anyone has its answer. `miss`: the one that finds it dead. */
interface Trouble { kill?: string; lose?: string; miss?: string; time?: number; /** No other watcher comes after the one that is killed. */ last?: true }

async function setUp(t: TestContext, routes: Routes = {}) {
  const home = mkdtempSync(join(tmpdir(), "undo-"));
  const cluster = await control({ exec: () => ({ output: "0\n" }) });
  const client = await connect({ endpoint: "api.virtax.example", apiKey: "test" });
  const store = new Store(join(home, "ledger.db"));
  const guest = { address: "10.64.255.200", sites: ["bank.example"], ca: "OUR CA\n", cut: "", relay: { script: "the relay", cert: "THE CERT", key: "THE KEY" }, group: [...NAMES] };
  const server = createServer(operatorsDoor(store, new Sender(store, routes), guest));
  const socket = join(home, "operator.sock");
  await new Promise<void>((done) => server.listen(socket, done));
  const gateway = operator(socket);
  t.mock.method(console, "error", () => undefined);
  t.after(async () => {
    server.close();
    await client.close();
    await cluster.close();
    store.close();
    rmSync(home, { recursive: true });
  });
  const { ledger } = store;
  const controller = new Controller(client, gateway);
  const first = Object.fromEntries(await Promise.all(NAMES.map(async (name) => [name, (await controller.start({ name: name.split(".")[0]!, image: "docker.io/library/busybox:1.37", as: name })).id]))) as Record<Name, string>;

  const segmentOf = (name: Name) => [...ledger.segments.values()].findLast(({ id }) => path(ledger, id)[0]!.name === name)!;
  /** The machine that is called this now. */
  const now = (name: Name): string => segmentOf(name).machine;
  /** The relays: each machine is given what can be given without a save. */
  const give = (): void => {
    for (const machine of ledger.open.keys()) if (!ledger.gated.has(machine)) for (const what of toGive(ledger, machine).now) store.run({ do: "give", machine, what });
  };
  const did: string[] = [];
  let struck = 0;
  /** Watchers, one after the other, until none has anything left to do. */
  const watch = async ({ kill, lose, miss, time = 1, last }: Trouble = {}): Promise<void> => {
    let times = 0;
    const strikes = (): boolean => ++times === time;
    const over = performance.now() + 8_000;
    for (let idle = false; !idle; ) {
      const life = { over: false };
      const mine: Operator = {
        ...gateway,
        run: async (command) => {
          const dies = (command.do === lose || command.do === miss) && strikes();
          if (!dies) return gateway.run(command);
          struck += 1;
          if (command.do === lose) await gateway.run(command);
          throw Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET", syscall: "read" });
        },
      };
      const at = async (step: string): Promise<void> => {
        if (step !== kill || !strikes()) return;
        struck += 1;
        life.over = true;
        await never;
      };
      const watcher = new Watcher(held(mine, life), new Controller(held(client, life), held(mine, life), { takeOver: 400, at }), (line) => did.push(line), 100, 400);
      const doing = new Set<Promise<void>>();
      while (!life.over && !idle) {
        assert.ok(performance.now() < over, `the watcher does not come to rest: ${JSON.stringify(await gateway.guesses())}`);
        for (const each of await Promise.race([watcher.look(), sleep(1_000, [])])) {
          const ends: Promise<void> = each.finally(() => doing.delete(ends));
          doing.add(ends);
        }
        await sleep(5);
        give();
        idle = !life.over && doing.size === 0 && Object.values(await gateway.guesses()).every((list) => list.length === 0);
      }
      if (last && life.over) return;
    }
  };
  const ask = (name: Name, key: string, route: string, guess?: string): string => {
    const event = store.run({ do: "ask", machine: now(name), key, route, body: key, ...(guess ? { guess } : {}) });
    assert.ok(event?.is === "asked");
    return event.effect;
  };
  const say = (from: Name, to: Name, body: string): string => {
    const event = store.run({ do: "post", machine: now(from), key: `${from} ${body}`, to, body });
    assert.ok(event?.is === "posted");
    return event.message;
  };
  const heard = (name: Name): string[] => path(ledger, segmentOf(name).id).flatMap((segment) => segment.heard ?? []);
  /** What there is in virtax, and whether it is all that should be. */
  const tidy = async (): Promise<void> => {
    assert.deepEqual((await client.machine.list()).map(({ id }) => id as string).sort(), NAMES.map(now).sort(), "one machine for each name, and no other is left");
    assert.equal((await client.network.list()).length, NAMES.length, "and no network");
  };
  return { client, controller, store, ledger, gateway, first, now, segmentOf, give, watch, ask, say, heard, tidy, did, struck: () => struck, socket, home };
}

/** The payment that is guessed spreads to three machines. The counter was served before that. */
async function spread(all: Awaited<ReturnType<typeof setUp>>, trouble?: Trouble) {
  const { ledger, store, give, watch, ask, say, now, heard } = all;
  const early = say(COUNTER, WAREHOUSE, "how many are left?");
  give();
  store.run({ do: "reply", machine: now(WAREHOUSE), message: early, answer: "200 forty" });
  give();
  const pay = ask(FRONT, "pay", "bank", '{"status":"paid"}');
  await watch(trouble);
  const paid = say(FRONT, WAREHOUSE, "it is paid");
  assert.deepEqual(toGive(ledger, now(WAREHOUSE)).now, [], "not before it is saved");
  await watch(trouble);
  assert.ok(heard(WAREHOUSE).includes(paid));
  const parcel = ask(WAREHOUSE, "parcel", "courier");
  const booked = say(WAREHOUSE, BOOKS, "book it");
  await watch(trouble);
  assert.ok(heard(BOOKS).includes(booked));
  return { pay, paid, parcel, booked };
}

function wrong({ store, ledger }: Awaited<ReturnType<typeof setUp>>, pay: string): void {
  const { segment } = ledger.effects.get(pay)!;
  store.run({ do: "commit", checkpoint: segment, manifest: manifestOf(ledger, segment) });
  store.run({ do: "send", effect: pay });
  store.run({ do: "settle", effect: pay, as: "rejected", answer: "402 declined", verdict: "wrong" });
}

/** All is as if nobody had ever been told that it was paid, and everything goes on from there. */
async function wentBack(all: Awaited<ReturnType<typeof setUp>>, { pay, paid, parcel, booked }: Awaited<ReturnType<typeof spread>>): Promise<void> {
  const { ledger, store, first, now, segmentOf, heard, give, watch, ask, say, tidy, did } = all;
  await tidy();
  for (const name of [FRONT, WAREHOUSE, BOOKS] as const) {
    assert.notEqual(now(name), first[name], `${name} is another machine`);
    assert.equal(segmentOf(name).state, "open");
    assert.deepEqual([...dependsOn(ledger, segmentOf(name).id)], []);
  }
  assert.equal(now(COUNTER), first[COUNTER], "who never heard of it is the same machine");
  assert.ok([...ledger.segments.values()].filter(({ machine }) => machine === first[COUNTER]).every(({ state }) => state !== "void"));
  assert.equal(segmentOf(FRONT).parent, ledger.effects.get(pay)!.segment, "back in the moment it asked");
  assert.ok(!heard(WAREHOUSE).includes(paid) && !heard(BOOKS).includes(booked));
  assert.equal(heard(WAREHOUSE).length, 1, "what it heard before that stays");
  assert.equal(ledger.effects.get(parcel)!.state, "discarded");
  assert.equal(nextToSend(ledger), undefined);
  for (const name of [FRONT, WAREHOUSE, BOOKS]) assert.equal([...ledger.segments.values()].filter(({ undone, id }) => undone && path(ledger, id)[0]!.name === name).length, 1, `${name} went back once`);

  // The truth needs no save.
  store.run({ do: "told", effect: pay, to: now(FRONT) });
  const declined = say(FRONT, WAREHOUSE, "it was declined");
  give();
  assert.ok(heard(WAREHOUSE).includes(declined));
  const mail = ask(WAREHOUSE, "sorry", "courier");
  const before = did.length;
  await watch();
  assert.equal(did.length, before);
  const { checkpoint } = await all.controller.checkpoint(now(WAREHOUSE));
  store.run({ do: "commit", checkpoint, manifest: mail });
  assert.equal(nextToSend(ledger)?.id, mail, "and what it asks for now can leave");
}

test("three machines go back at once, each to just before it could have heard, and a fourth goes on", async (t) => {
  const all = await setUp(t);
  const story = await spread(all);
  const { did, watch, gateway, client } = all;
  wrong(all, story.pay);
  assert.deepEqual((await gateway.guesses()).rewind.map(({ name }) => name), [FRONT, WAREHOUSE, BOOKS]);
  // Not one after the other: none of them is ready before the last has begun.
  let waiting = 0, most = 0;
  const { create } = client.machine;
  const slow = async (...given: Parameters<typeof create>): Promise<unknown> => {
    most = Math.max(most, ++waiting);
    await sleep(100);
    waiting -= 1;
    return create.apply(client.machine, given);
  };
  const mocked = t.mock.method(client.machine, "create", slow as typeof create);
  await watch();
  mocked.mock.restore();
  assert.equal(most, 3);
  for (const name of [FRONT, WAREHOUSE, BOOKS]) assert.equal(did.filter((line) => line.startsWith(`${story.pay} was guessed wrong: ${name}, `)).length, 1);
  await wentBack(all, story);
});

for (const [kill, times] of [["undo-fenced", 3], ["undo-networked", 3], ["undo-created", 3], ["undo-restored", 3]] as const)
  for (let time = 1; time <= times; time++) test(`the watcher is killed at ${kill}, for machine ${time} of 3, and the next one finishes`, async (t) => {
    const all = await setUp(t);
    const story = await spread(all);
    wrong(all, story.pay);
    await all.watch({ kill, time });
    assert.equal(all.struck(), 1);
    await wentBack(all, story);
  });

for (const trouble of [{ kill: "checkpoint-captured" }, { lose: "close-gate" }, { lose: "seal" }, { miss: "seal" }]) test(`every save on the way is cut short once: ${Object.entries(trouble).flat().join(" ")}`, async (t) => {
  const all = await setUp(t);
  const story = await spread(all, trouble);
  assert.equal(all.struck(), 3, "for each of the three");
  // Only a watcher that is killed has to leave its save behind. Any other one is still there when the gateway is back.
  if (!("kill" in trouble)) assert.equal((await all.client.point.list()).length, 3, "nobody is saved twice for it");
  wrong(all, story.pay);
  await all.watch();
  await wentBack(all, story);
});

for (const how of ["lose", "miss"]) for (const command of ["undo", "bind", "restored"]) test(how === "lose" ? `the answer of the gateway is lost, after it has written down: ${command}` : `the gateway is not there when it is told: ${command}`, async (t) => {
  const all = await setUp(t);
  const story = await spread(all);
  wrong(all, story.pay);
  await all.watch({ [how]: command, time: 2 });
  assert.equal(all.struck(), 1);
  await wentBack(all, story);
});

test("an old machine is not forgotten when the one in its place goes back too, before the first undo was finished", async (t) => {
  const all = await setUp(t);
  const { ledger, store, watch, ask, now, first, tidy, segmentOf, client } = all;
  const one = ask(FRONT, "one", "bank", "paid");
  await watch();
  const two = ask(FRONT, "two", "bank", "paid");
  await watch();
  store.run({ do: "refuse", effect: two, reason: "not this one" });
  await watch({ kill: "undo-restored", last: true });
  assert.ok((await client.machine.list()).some(({ id }) => id === first[FRONT]), "the first machine is still there");
  const second = now(FRONT);
  assert.notEqual(second, first[FRONT]);
  store.run({ do: "refuse", effect: one, reason: "nor this one" });
  await watch();
  assert.notEqual(now(FRONT), second);
  assert.equal(segmentOf(FRONT).parent, ledger.effects.get(one)!.segment);
  await tidy();
});

test("an undo that is killed twice, before it has a machine and before the old one is gone, leaves nothing behind", async (t) => {
  const all = await setUp(t);
  const story = await spread(all);
  wrong(all, story.pay);
  await all.watch({ kill: "undo-networked", last: true });
  assert.ok((await all.client.network.list()).length > NAMES.length, "a network without a machine");
  await all.watch({ kill: "undo-restored", time: 3, last: true });
  assert.ok((await all.gateway.guesses()).finish.length > 0);
  await all.watch();
  await wentBack(all, story);
});

test("a gate that a killed watcher left closed is opened, also when nothing asks for a save any more", async (t) => {
  const all = await setUp(t);
  const { ledger, store, watch, ask, now, did } = all;
  const pay = ask(FRONT, "pay", "bank", "paid");
  await watch({ kill: "checkpoint-captured", last: true });
  assert.ok(ledger.gated.has(now(FRONT)));
  store.run({ do: "refuse", effect: pay, reason: "no" });
  assert.deepEqual((await all.gateway.guesses()).save, [], "its program can be told the truth now, and needs no save");
  assert.throws(() => ask(FRONT, "next", "bank"), /a checkpoint is being taken/);
  await watch();
  assert.equal(did.at(-1), `${now(FRONT)} goes on: a save of it was cut short, and had left its gate closed`);
  ask(FRONT, "next", "bank");
});

test("a gate that somebody has closed just now is left alone", async (t) => {
  const { store, gateway, client, now, ledger } = await setUp(t);
  const machine = now(FRONT);
  const watcher = new Watcher(gateway, new Controller(client, gateway), () => undefined, 100, 200);
  const look = async (ms: number): Promise<void> => {
    for (const over = performance.now() + ms; performance.now() < over; await sleep(10)) await Promise.all(await watcher.look());
  };
  store.run({ do: "close-gate", machine });
  await look(130);
  store.run({ do: "close-gate", machine });
  const { ticket } = { ticket: ledger.gated.get(machine) };
  await look(130);
  assert.equal(ledger.gated.get(machine), ticket, "the time of the one before does not count for this one");
  await look(200);
  assert.ok(!ledger.gated.has(machine));
});

test("a machine that goes back while it is saved leaves no save behind that nobody knows", async (t) => {
  const all = await setUp(t);
  const { client, store, ledger, watch, ask, tidy } = all;
  const pay = ask(FRONT, "pay", "bank", "paid");
  await watch();
  ask(FRONT, "more", "bank", "paid");
  const { waitForReady } = client;
  let begun = false;
  const slow = async (...given: Parameters<typeof waitForReady>): Promise<unknown> => {
    const point = await waitForReady.apply(client, given);
    begun = true;
    // Ready, and before we hear of it the machine is put back.
    while (ledger.open.has(all.first[FRONT])) await sleep(5);
    return point;
  };
  const mocked = t.mock.method(client, "waitForReady", slow as typeof waitForReady);
  const watching = watch();
  while (!begun) await sleep(5);
  store.run({ do: "refuse", effect: pay, reason: "no" });
  await watching;
  mocked.mock.restore();
  await tidy();
  const known = [...ledger.segments.values()].flatMap(({ point }) => point ?? []);
  assert.deepEqual((await client.point.list()).map(({ id }) => id as string).sort(), known.sort());
});

/** The command line. Not with spawnSync: the gateway that it asks is in this process. */
const typed = (socket: string) => (...words: string[]): Promise<{ status: unknown; out: string; err: string }> =>
  new Promise((done) => execFile(process.execPath, [join(import.meta.dirname, "../src/cli.ts"), ...words], { env: { PATH: process.env["PATH"], UNDO_SOCKET: socket } }, (error, out, err) => done({ status: error ? error.code : 0, out, err })));

test("one yes for the group: what the others are built on leaves first, with an id that nobody knew yet", async (t) => {
  const arrived: string[] = [];
  const world = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += String(chunk);
    arrived.push(`${request.url} ${body}`);
    if (body === "badly put") response.statusCode = 400;
    response.end(request.url === "/bank" ? '{"status":"paid","id":"ch_12345678"}' : "{}");
  });
  await new Promise<void>((done) => world.listen(0, "127.0.0.1", done));
  t.after(() => world.close());
  const { port } = world.address() as { port: number };
  // The route now expects a different field. The payment must still use the reviewed id path.
  const all = await setUp(t, { bank: { url: `http://127.0.0.1:${port}/bank`, guess: '{"status":"paid","newId":"@id"}' }, courier: { url: `http://127.0.0.1:${port}/courier` } });
  const { ledger, store, controller, now, ask } = all;
  const pay = ask(FRONT, "pay", "bank", '{"status":"paid","id":"@id"}');
  const id = `undoid${"0".repeat(32)}`;
  store.run({ do: "made", effect: pay, ids: [id] });
  await all.watch();
  all.say(FRONT, WAREHOUSE, `paid with ${id}`);
  await all.watch();
  const parcel = ask(WAREHOUSE, `parcel for ${id}`, "courier");
  const { checkpoint } = await controller.checkpoint(now(WAREHOUSE));
  const undo = typed(all.socket);
  const last = (await undo("review", "--group")).out.trimEnd().split("\n").at(-1)!;
  const paid = ledger.effects.get(pay)!.segment;
  const manifest = `${parcel}(${id}=the true id, not known yet)`;
  assert.equal(last, `undo commit ${paid} ${pay} ${checkpoint} '${manifest}'`);

  // All of it or none.
  const other = ask(COUNTER, "badly put", "courier");
  const { checkpoint: third } = await controller.checkpoint(now(COUNTER));
  const none = await undo("commit", third, other, paid, "something else");
  assert.equal(none.err, "undo: the gateway refused: what this commit releases is not what was reviewed\n");
  assert.ok(![...ledger.segments.values()].some(({ committed }) => committed));

  const { status, err } = await undo("commit", paid, pay, checkpoint, manifest);
  assert.deepEqual([status, err], [0, ""]);
  assert.deepEqual(arrived, ["/bank pay", "/courier parcel for ch_12345678"]);

  // What waits for another machine does not hide what a person has to see to.
  const next = ask(FRONT, "pay again", "bank", '{"status":"paid","id":"@id"}');
  await all.watch();
  all.say(FRONT, WAREHOUSE, "paid again");
  await all.watch();
  const second = ask(WAREHOUSE, "another parcel", "courier");
  const { checkpoint: later } = await controller.checkpoint(now(WAREHOUSE));
  const both = await undo("commit", third, other, later, second);
  assert.equal(both.status, 1);
  assert.match(both.err, new RegExp(`${second} waits for ${next} of ${FRONT} .*nobody has said yes to it yet\\nNOT all of it was sent\\. Say what became`));

  const again = new Store(join(all.home, "copy.db"));
  t.after(() => again.close());
  assert.throws(() => again.runAll([{ do: "begin", machine: "a" }, { do: "begin", machine: "a" }]), /already has a history/);
  assert.equal(again.ledger.count, 0);
  await all.watch();
  assert.deepEqual(NAMES.map(all.now), NAMES.map((name) => all.first[name]), "and nobody goes back");
});

test("when the disk is full, nothing of a commit is kept, and the reason is said", (t) => {
  const home = mkdtempSync(join(tmpdir(), "undo-"));
  t.after(() => rmSync(home, { recursive: true }));
  const file = join(home, "ledger.db");
  new Store(file).close();
  const db = new DatabaseSync(file);
  db.exec("CREATE TRIGGER full BEFORE INSERT ON events WHEN NEW.seq = 2 BEGIN SELECT RAISE(ROLLBACK, 'the disk is full'); END");
  db.close();
  const store = new Store(file);
  t.after(() => store.close());
  assert.throws(() => store.runAll([{ do: "begin", machine: "a" }, { do: "begin", machine: "b" }]), /the disk is full/);
  assert.equal(store.ledger.count, 0);
  assert.equal(store.run({ do: "begin", machine: "a" })?.is, "begun");
});

test("a person sees what the whole group asks for and waits for, and says yes to all of it at once", async (t) => {
  const all = await setUp(t);
  const { ledger, store, now, controller, ask, watch } = all;
  const undo = typed(all.socket);
  const { pay, parcel } = await spread(all);
  const early = await undo("review", "--group");
  assert.match(early.out, new RegExp(`NOT HERE YET: ${parcel}, asked for since that save\\. To see it here: undo checkpoint ${now(WAREHOUSE)}`));
  const { checkpoint } = await controller.checkpoint(now(WAREHOUSE));

  const { out, status } = await undo("review", "--group");
  assert.equal(status, 0);
  for (const name of NAMES) assert.match(out, new RegExp(`^${name}  ${now(name)}  (cp_\\d+|not saved yet)$`, "m"));
  assert.match(out, new RegExp(`${parcel} waits for ${pay} of ${FRONT} \\(${now(FRONT)}\\): nobody has said yes to it yet`));
  const asked = ledger.effects.get(pay)!.segment;
  const yes = `undo commit ${asked} ${pay} ${checkpoint} ${parcel}`;
  assert.equal(out.trimEnd().split("\n").at(-1), yes);
  const { machines, back } = JSON.parse((await undo("review", "--group", "--json")).out) as { machines: { name: string; manifest: string; waits: unknown }[]; back: number };
  assert.equal(back, 0);
  // The four were started at once, so the order that they got their names in is a race; what each is asked for is not.
  const byName = (one: [string, string], other: [string, string]): number => (one[0] < other[0] ? -1 : one[0] > other[0] ? 1 : 0);
  assert.deepEqual(machines.map(({ name, manifest }) => [name, manifest] as [string, string]).sort(byName),
    ([[FRONT, pay], [WAREHOUSE, parcel], [BOOKS, "nothing"], [COUNTER, "nothing"]] as [string, string][]).sort(byName));

  // Yes to the parcel alone: it waits, and that is said.
  const single = await undo("review", checkpoint);
  assert.match(single.out, /Other machines must go first:/);
  const alone = await undo("commit", checkpoint, parcel);
  assert.equal(alone.status, 1);
  assert.match(alone.err, new RegExp(`NOT all of it was sent yet\\. .*\\n  ${parcel} waits for ${pay} of ${FRONT}`));
  assert.equal(ledger.effects.get(parcel)!.state, "approved");

  // The gateway dies before it answers: nobody claims to know.
  const dead = join(all.home, "dead.sock");
  const dies = createServer((request) => void request.socket.destroy());
  await new Promise<void>((done) => dies.listen(dead, done));
  t.after(() => dies.close());
  const lost = await typed(dead)("commit", asked, pay);
  assert.deepEqual([lost.status, lost.out], [1, ""]);
  assert.match(lost.err, /^The gateway went away before it answered \(.*\), so we cannot say whether this was committed\. .*\n$/);

  store.run({ do: "refuse", effect: pay, reason: "no" });
  const wrong = await undo("review", "--group");
  assert.match(wrong.out, /A guess was wrong, and 3 of these machines have yet to go back/);
  assert.doesNotMatch(wrong.out, /^undo commit/m);
  await watch();
  assert.equal(ledger.effects.get(parcel)!.state, "discarded", "what a person had said yes to does not leave either");
});

test("a machine that somebody removed is forgotten: the others can be saved and sent, and its name is taken again", async (t) => {
  const all = await setUp(t);
  const { ledger, client, controller, gateway, now, ask, watch, store } = all;
  const saved = ask(COUNTER, "saved", "courier");
  const { checkpoint } = await controller.checkpoint(now(COUNTER));
  const lost = ask(COUNTER, "lost", "courier");
  const old = now(COUNTER) as Machine["id"];
  await assert.rejects(controller.forget(old), /is still there\. Remove it first: vx machine remove/);
  assert.equal(ledger.effects.get(lost)!.state, "held", "and nothing was given up");
  await client.machine.stop(old, { force: true, wait: true });
  await client.machine.remove(old);

  // This is what was wrong: it could not be saved, and was in the way of everybody.
  assert.match((await typed(all.socket)("review", "--group")).out, new RegExp(`NOT HERE YET: ${lost}`));
  assert.deepEqual(await controller.forget(old), { name: COUNTER, lost: [lost] });
  await assert.rejects(controller.forget(old), /has no open history/);
  const { out } = await typed(all.socket)("review", "--group");
  assert.match(out, new RegExp(`^${COUNTER}  ${old}  ${checkpoint}  removed since then$`, "m"));
  assert.doesNotMatch(out, /NOT HERE YET/);
  assert.equal(out.trimEnd().split("\n").at(-1), `undo commit ${checkpoint} ${saved}`);

  await watch();
  assert.deepEqual((await client.machine.list()).length, NAMES.length - 1, "nobody puts another in its place by himself");
  // Its save goes, and what it had saved can be sent all the same.
  const { checkpoints } = await controller.clean();
  assert.deepEqual(checkpoints, [checkpoint]);
  assert.equal((await client.point.list()).length, 0);
  store.run({ do: "commit", checkpoint, manifest: saved });
  assert.equal(nextToSend(ledger)?.id, saved);

  const again = await controller.start({ name: "counter", image: "docker.io/library/busybox:1.37", as: COUNTER });
  store.run({ do: "send", effect: saved });
  store.run({ do: "settle", effect: saved, as: "sent", answer: "200 {}" });
  assert.deepEqual((await gateway.group()).machines.map(({ name, machine }) => [name, machine]).at(-1), [COUNTER, again.id]);
  await spread(all);
});

test("the guess of a machine that was removed since was wrong: the others go back, and a person is told what is left to do", async (t) => {
  const world = createServer((request, response) => {
    if (request.url === "/bank") response.statusCode = 402;
    response.end("{}");
  });
  await new Promise<void>((done) => world.listen(0, "127.0.0.1", done));
  t.after(() => world.close());
  const { port } = world.address() as { port: number };
  const all = await setUp(t, { bank: { url: `http://127.0.0.1:${port}/bank`, guess: '{"status":"paid"}' }, courier: { url: `http://127.0.0.1:${port}/courier` } });
  const { ledger, client, controller, first, now, tidy, watch } = all;
  const { pay } = await spread(all);
  const old = first[FRONT] as Machine["id"];
  await client.machine.stop(old, { force: true, wait: true });
  await client.machine.remove(old);
  await controller.forget(old);
  const { segment } = ledger.effects.get(pay)!;
  const { status, err } = await typed(all.socket)("commit", segment, manifestOf(ledger, segment));
  assert.equal(status, 1);
  assert.match(err, new RegExp(`^${pay} was guessed wrong\\. Its machine was removed, so nobody can tell it\\. .*undo told ${pay}`));
  await watch();
  for (const name of [WAREHOUSE, BOOKS] as const) assert.notEqual(now(name), first[name], `${name} went back`);
  assert.equal(now(COUNTER), first[COUNTER]);
  assert.ok(!ledger.open.has(first[FRONT]), "and nobody took the place of the one that is gone");
  // Whoever removes a machine by hand leaves its network, as in virtax itself.
  for (const { id } of (await client.network.list()).filter(({ name }) => name === "front")) await client.network.remove(id);
  await controller.start({ name: "front", image: "docker.io/library/busybox:1.37", as: FRONT });
  await tidy();
});

test("what is to be typed can be typed, whatever ids we made up", () => {
  assert.equal(word("eff_1,eff_2"), "eff_1,eff_2");
  assert.equal(word("eff_2(undoid0=the true id, not known yet)"), "'eff_2(undoid0=the true id, not known yet)'");
  assert.equal(word("it's"), "'it'\\''s'");
});
