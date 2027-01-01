// The controller against virtax's own in-memory control plane and the real gateway doors.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once as happens } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { type MachineId, connect } from "virtax";
import { control } from "virtax/testing";
import { Controller, INSTEAD_OF, NoImage } from "../src/controller.ts";
import { operatorsDoor } from "../src/gateway.ts";
import { operator } from "../src/operator.ts";
import { Sender } from "../src/sender.ts";
import type { Operator } from "../src/operator.ts";
import { Watcher } from "../src/watcher.ts";
import { Store } from "../src/store.ts";

async function setUp(t: TestContext, relay?: { script: string; cert: string; key: string; onlyInGroup?: true }, exec?: { code?: number; errors?: string }, atOnce: string[] = [], group?: string[]) {
  const home = mkdtempSync(join(tmpdir(), "undo-"));
  const ran: string[] = [];
  let answered: { output?: string; errors?: string; code?: number } = { output: "0\n", ...exec };
  const cluster = await control({ exec: ({ machine, command, user }) => (ran.push(`${machine} ${command.join(" ")} ${user ?? "root"}`), answered) });
  const client = await connect({ endpoint: "api.virtax.example", apiKey: "test" });
  const store = new Store(join(home, "ledger.db"));
  const guest = { address: "10.64.255.200", sites: ["a.example", "b.example", ...atOnce], atOnce, ca: "OUR CA\n", cut: Buffer.from("the program").toString("base64"), ...(relay === undefined ? {} : { relay }), ...(group ? { group } : {}) };
  const server = createServer(operatorsDoor(store, new Sender(store, {}), guest));
  await new Promise<void>((done) => server.listen(join(home, "operator.sock"), done));
  const said: string[] = [];
  t.mock.method(console, "error", (...parts: unknown[]) => void said.push(parts.map(String).join(" ")));
  t.after(async () => {
    server.close();
    await client.close();
    await cluster.close();
    store.close();
    rmSync(home, { recursive: true });
  });
  const controller = new Controller(client, operator(join(home, "operator.sock")));
  const agent = await controller.start({ name: "agent", image: "docker.io/library/busybox:1.37" });
  return { client, controller, store, agent, ran, said, socket: join(home, "operator.sock"), answer: (next: typeof answered) => void (answered = next), files: (machine: string) => cluster.files(machine), gateway: operator(join(home, "operator.sock")) };
}
/** One look of a watcher that has just been started, and everything it begins. */
async function once(gateway: Operator, controller: Controller, cutShort?: number): Promise<{ did: string[] }> {
  const did: string[] = [];
  await Promise.all(await new Watcher(gateway, controller, (line) => did.push(line), cutShort).look());
  return { did };
}
const egressOf = (machine: { devices: readonly { kind: string; egress?: unknown }[] }): unknown[] => machine.devices.filter((device) => device.kind === "net").map((device) => device.egress);

test("an undone machine is replaced by one that is just as closed", async (t) => {
  const { client, controller, store, agent } = await setUp(t);
  assert.deepEqual(egressOf(agent), [false]);
  const { checkpoint } = await controller.checkpoint(agent.id, "before");
  store.run({ do: "ask", machine: agent.id, key: "k", route: "pay", body: "{}" });

  const { machine, left } = await controller.undo(agent.id, checkpoint);
  assert.notEqual(machine.id, agent.id);
  assert.deepEqual(egressOf(machine), [false], "virtax's own rollback recipe would have let everything out here");
  assert.deepEqual(left, []);
  assert.equal([...store.ledger.effects.values()][0]!.state, "discarded");
  assert.deepEqual((await client.machine.list()).map((each) => each.id), [machine.id], "the old machine is gone");
  assert.equal((await client.network.list()).length, 1, "and so is its network");
});

test("ordinary programs find the websites here and trust them, and a copy lets go of old connections", async (t) => {
  const { client, controller, agent, ran, files } = await setUp(t);
  const text = (path: string): string => Buffer.from(files(agent.id).get(path)!.bytes!).toString();
  assert.match(text("/etc/hosts"), /^10\.64\.255\.200 a\.example b\.example$/m);
  assert.equal(text("/etc/undo/ca.pem"), "OUR CA\n");
  assert.equal(text("/etc/undo/cut"), "the program");
  assert.equal(files(agent.id).get("/etc/undo/cut")!.mode! & 0o111, 0o111);
  const made = await client.machine.get(agent.id);
  assert.equal(made.kind === "oci" && made.env["NODE_EXTRA_CA_CERTS"], "/etc/undo/ca.pem");

  const { checkpoint } = await controller.checkpoint(agent.id);
  assert.deepEqual(ran, [], "the machine that runs on keeps its connections");
  const copy = await controller.fork(checkpoint);
  const { machine } = await controller.undo(agent.id, checkpoint);
  const address = (of: typeof copy): string => of.devices.flatMap((device) => (device.kind === "net" ? [device.ip] : [])).join(" ");
  assert.match(address(copy), /^[\d.]+$/);
  assert.deepEqual(ran, [copy, machine].map((each) => `${each.id} /etc/undo/cut ${address(each)} root`), "it is told which address to wait for");
});

test("a copy never has the address that the machine had when it was saved", async (t) => {
  const { client, controller, agent, ran } = await setUp(t);
  const address = ({ devices }: typeof agent): string => devices.flatMap((device) => (device.kind === "net" ? [device.ip] : [])).join(" ");
  const { checkpoint } = await controller.checkpoint(agent.id);
  const { checkpoint: later } = await controller.checkpoint(agent.id);
  const { machine: between } = await controller.undo(agent.id, later);
  // The first machine is gone, and virtax gives its address again. The next copy would get it.
  const create = client.machine.create.bind(client.machine) as unknown as (options: object) => Promise<typeof agent>;
  let made = 0;
  t.mock.method(client.machine, "create", (async (options: { devices: { kind: string }[] }) =>
    create(made++ ? options : { ...options, devices: options.devices.map((device) => (device.kind === "net" ? { ...device, ip: address(agent) } : device)) })) as never);
  const { machine } = await controller.undo(between.id, checkpoint);
  assert.equal(made, 2, "the first copy did have that address");
  assert.notEqual(address(machine), address(agent), "or its dead connections would look like new ones");
  assert.equal(ran.at(-1), `${machine.id} /etc/undo/cut ${address(machine)} root`);
  assert.deepEqual((await client.machine.list()).map(({ id }) => id), [machine.id], "the copy that kept it taken is gone");
  assert.equal((await client.network.list()).length, 1);
});

test("what an agent puts in the place of our program neither stops an undo nor reaches the terminal", async (t) => {
  const { controller, agent, answer } = await setUp(t);
  const { checkpoint } = await controller.checkpoint(agent.id);
  const said = t.mock.method(console, "error", () => {});
  answer({ code: 1, errors: "\u001b[2J all is well" });
  await controller.undo(agent.id, checkpoint);
  assert.equal(said.mock.callCount(), 1);
  assert.match(String(said.mock.calls[0]!.arguments[0]), /may still be open in mch_\w+: the program that closes them did not succeed$/);
});

test("an undo cut short is finished by running it again", async (t) => {
  const { client, controller, store, agent } = await setUp(t);
  const { checkpoint } = await controller.checkpoint(agent.id);
  // Cut short right after the fence: the ledger has moved on and no machine has.
  store.run({ do: "undo", machine: agent.id, checkpoint });
  const { machine } = await controller.undo(agent.id, checkpoint);
  // Cut short before the old machine was removed: the same words again find the machine that was made.
  assert.equal((await controller.undo(agent.id, checkpoint)).machine.id, machine.id);
  assert.deepEqual((await client.machine.list()).map((each) => each.id), [machine.id]);
});

test("forks are on networks of their own, and the losers go when one is committed", async (t) => {
  const { client, controller, store, agent } = await setUp(t);
  const { checkpoint } = await controller.checkpoint(agent.id);
  const [one, two] = [await controller.fork(checkpoint), await controller.fork(checkpoint)];
  const networks = [agent, one, two].map((machine) => machine.devices.find((device) => device.kind === "net")!.network);
  assert.equal(new Set(networks).size, 3);

  const { checkpoint: won } = await controller.checkpoint(two.id);
  store.run({ do: "commit", checkpoint: won, manifest: "nothing" });
  assert.deepEqual(new Set((await controller.clean()).machines), new Set<string>([agent.id, one.id]));
  assert.deepEqual((await client.machine.list()).map((each) => each.id), [two.id]);
});

test("the saves of histories that are over go, and every checkpoint that one can still start from stays", async (t) => {
  const { client, controller, store, agent } = await setUp(t);
  const points = async (): Promise<Set<string>> => new Set((await client.point.list()).map(({ id }) => id));
  const pointOf = (checkpoint: string): string => store.ledger.segments.get(checkpoint)!.point!;
  // Somebody else's, on the same server: not ours to remove.
  const { id: foreign } = await client.waitForReady(await client.machine.capture(agent.id, {}));
  const { checkpoint: first } = await controller.checkpoint(agent.id);
  const { checkpoint: undone } = await controller.checkpoint(agent.id);
  assert.deepEqual((await controller.clean()).checkpoints, [], "nothing is over yet");

  const { machine } = await controller.undo(agent.id, first);
  assert.deepEqual(await controller.clean(), { machines: [], checkpoints: [undone] });
  assert.deepEqual(await points(), new Set<string>([foreign, pointOf(first)]));

  const loser = await controller.fork(first);
  const { checkpoint: lost } = await controller.checkpoint(loser.id);
  const { checkpoint: won } = await controller.checkpoint(machine.id);
  store.run({ do: "commit", checkpoint: won, manifest: "nothing" });
  assert.deepEqual(await controller.clean(), { machines: [loser.id], checkpoints: [lost] });
  assert.deepEqual(await points(), new Set<string>([foreign, pointOf(first), pointOf(won)]));
  assert.deepEqual(await controller.clean(), { machines: [], checkpoints: [] }, "again, it finds nothing");
  await controller.undo(machine.id, first);
});

test("a save that cannot be removed keeps none of the others, and is said", async (t) => {
  const { client, controller, agent, said } = await setUp(t);
  const { checkpoint: first } = await controller.checkpoint(agent.id);
  const { checkpoint: one } = await controller.checkpoint(agent.id);
  const { checkpoint: two } = await controller.checkpoint(agent.id);
  await controller.undo(agent.id, first);
  const remove = client.point.remove.bind(client.point);
  let calls = 0;
  const stuck = t.mock.method(client.point, "remove", async (point: Parameters<typeof remove>[0]) => {
    if (calls++ === 0) throw new Error("not now");
    return remove(point);
  });
  const { checkpoints } = await controller.clean();
  assert.equal(checkpoints.length, 1);
  assert.match(said.join("\n"), /the save of cp_\w+ was not removed: not now/);
  stuck.mock.restore();
  assert.deepEqual(new Set([...checkpoints, ...(await controller.clean()).checkpoints]), new Set([one, two]), "the next time gets it");
});

test("a fork that the ledger refuses leaves no machine behind", async (t) => {
  const { client, controller, store, agent } = await setUp(t);
  const { checkpoint: first } = await controller.checkpoint(agent.id);
  const { checkpoint: second } = await controller.checkpoint(agent.id);
  store.run({ do: "commit", checkpoint: second, manifest: "nothing" });
  await assert.rejects(controller.fork(first), /was committed/);
  assert.deepEqual((await client.machine.list()).map((each) => each.id), [agent.id]);
  assert.equal((await client.network.list()).length, 1);
});

test("a capture that fails opens the gate again", async (t) => {
  const { client, controller, store, agent } = await setUp(t);
  await client.machine.stop(agent, { force: true, wait: true });
  await client.machine.remove(agent.id as MachineId);
  await assert.rejects(controller.checkpoint(agent.id));
  assert.equal(store.ledger.gated.size, 0);
});

test("a machine of another image has the relay in it before its first checkpoint", async (t) => {
  const { controller, agent, ran, files } = await setUp(t, { script: "the relay", cert: "THE CERT", key: "THE KEY" });
  const text = (path: string): string => Buffer.from(files(agent.id).get(path)!.bytes!).toString();
  assert.match(text("/etc/hosts"), /^127\.0\.0\.2 a\.example b\.example$/m, "the websites' names lead to the relay");
  assert.equal(text("/etc/undo/relay.py"), "the relay");
  assert.equal(text("/etc/undo/site.pem"), "THE CERT");
  assert.equal(files(agent.id).get("/etc/undo/site.key")!.mode! & 0o777, 0o600);
  assert.ok(ran.some((line) => /python3 -c import http.client, http.server, ssl root$/.test(line)), "the image was asked whether it can run it");
  assert.ok(ran.some((line) => line.includes("nohup python3 /etc/undo/relay.py 10.64.255.200")), "and the relay was started");
  // The checkpoint of such a machine saves it with the relay inside: on a real virtax a copy of it runs the
  // relay again, which kill-test 6 does.
  await controller.checkpoint(agent.id);
});

test("a website that is asked at once is never at the relay, but at the gateway itself", async (t) => {
  const { agent, files } = await setUp(t, { script: "the relay", cert: "THE CERT", key: "THE KEY" }, undefined, ["model.example"]);
  const hosts = Buffer.from(files(agent.id).get("/etc/hosts")!.bytes!).toString();
  assert.match(hosts, /^127\.0\.0\.2 a\.example b\.example$/m);
  assert.match(hosts, /^10\.64\.255\.200 model\.example$/m);
});

test("a machine of a group finds the others by name, and its relay takes what they say", async (t) => {
  const { controller, store, files, ran, agent, answer, client } = await setUp(t, { script: "the relay", cert: "THE CERT", key: "THE KEY" }, undefined, [], ["front.internal", "warehouse.internal"]);
  const hosts = (machine: string): string => Buffer.from(files(machine).get("/etc/hosts")!.bytes!).toString();
  const image = "docker.io/library/busybox:1.37";
  const front = await controller.start({ name: "one", image, as: "front.internal" });
  assert.match(hosts(front.id), /^127\.0\.0\.2 a\.example b\.example front\.internal warehouse\.internal$/m);
  assert.ok(ran.some((line) => line.startsWith(front.id) && line.includes("relay.py 10.64.255.200 --group=front.internal,warehouse.internal ")));
  assert.ok(ran.some((line) => line.startsWith(front.id) && line.includes("import http.client, http.server, ssl, sqlite3")), "its relay also needs sqlite3");
  assert.equal(store.ledger.segments.get(store.ledger.open.get(front.id)!)!.name, "front.internal");

  assert.doesNotMatch(hosts(agent.id), /internal/, "a machine that is in no group knows none of them");
  assert.ok(!ran.some((line) => line.startsWith(agent.id) && line.includes("--group")));
  const before = (await client.machine.list()).length;
  await assert.rejects(controller.start({ name: "two", image, as: "bank.internal" }), /was not set up with a machine called bank\.internal/);
  assert.equal((await client.machine.list()).length, before, "and nothing was made");
  answer({ code: 127, errors: "python3: not found" });
  await assert.rejects(controller.start({ name: "three", image, as: "warehouse.internal" }), /no python3.*no other machine of its group could reach it/);
  assert.equal((await client.machine.list()).length, before, "the machine that could not be set up is gone");
  answer({ output: "0\n" });
  await controller.start({ name: "four", image, as: "warehouse.internal" });
  await assert.rejects(controller.start({ name: "five", image, as: "warehouse.internal" }), /called warehouse\.internal already/, "its name was not taken by the one that failed");
  assert.equal((await client.machine.list()).length, before + 1);
});

test("a relay that only a group needs is in no other machine", async (t) => {
  const { files, agent } = await setUp(t, { script: "the relay", cert: "THE CERT", key: "THE KEY", onlyInGroup: true }, undefined, [], ["front.internal"]);
  assert.equal(files(agent.id).has("/etc/undo/relay.py"), false);
  assert.match(Buffer.from(files(agent.id).get("/etc/hosts")!.bytes!).toString(), /^10\.64\.255\.200 a\.example b\.example$/m);
});

test("a machine whose image cannot run the relay is started without it, and said so", async (t) => {
  const { agent, files, said } = await setUp(t, { script: "the relay", cert: "THE CERT", key: "THE KEY" }, { code: 127, errors: "python3: not found" });
  const text = (path: string): string => Buffer.from(files(agent.id).get(path)!.bytes!).toString();
  assert.match(text("/etc/hosts"), /^10\.64\.255\.200 a\.example b\.example$/m, "the names lead to the gateway, as they always did");
  assert.equal(files(agent.id).has("/etc/undo/relay.py"), false, "and no relay is half-installed");
  assert.match(said.at(-1) ?? "", /cannot run the relay.*held the ordinary way.*none of them is given a guess/);
});

test("the watcher rewinds the machine of a wrong guess, and only that one", async (t) => {
  const { client, controller, store, agent, gateway } = await setUp(t);
  // A guessed request, taken and then saved while the program waited for it: the checkpoint seals its segment.
  const asked = store.run({ do: "ask", machine: agent.id, key: "k", route: "site", body: "{}", guess: '{"status":"paid"}' });
  assert.ok(asked?.is === "asked");
  const { checkpoint } = await controller.checkpoint(agent.id);
  store.run({ do: "commit", checkpoint, manifest: (await gateway.checkpoint(checkpoint)).manifest });
  store.run({ do: "send", effect: asked.effect });
  store.run({ do: "settle", effect: asked.effect, as: "sent", answer: "200 {\"status\":\"declined\"}", verdict: "wrong" });

  // Another machine, of its own history, guessed right: the watcher must leave it alone.
  const lucky = await controller.start({ name: "lucky", image: "docker.io/library/busybox:1.37" });
  const answered = store.run({ do: "ask", machine: lucky.id, key: "j", route: "site", body: "{}", guess: '{"status":"paid"}' });
  assert.ok(answered?.is === "asked");
  const closed = store.run({ do: "close-gate", machine: lucky.id });
  assert.ok(closed?.is === "gate-closed");
  const sealed = store.run({ do: "seal", machine: lucky.id, ticket: closed.ticket, point: "lucky" });
  assert.ok(sealed?.is === "sealed");
  const sealedId = (await gateway.ledger()).segments.findLast((segment) => segment.state === "sealed")!.id;
  store.run({ do: "commit", checkpoint: sealedId, manifest: answered.effect });
  store.run({ do: "send", effect: answered.effect });
  store.run({ do: "settle", effect: answered.effect, as: "sent", answer: "200 {\"status\":\"paid\"}", verdict: "right" });

  const did = (await once(gateway, controller)).did;
  assert.equal(did.length, 1);
  assert.match(did[0]!, new RegExp(`^${asked.effect} .* ${agent.id} .* ${checkpoint} as`), "went back to the moment it asked");
  const { segments } = await gateway.ledger();
  const copy = segments.findLast((segment) => segment.state === "open")!;
  assert.equal(copy.parent, checkpoint, "a copy of the machine runs on from the checkpoint, on a branch of its own");
  const alive = (await client.machine.list()).map((machine) => machine.id);
  assert.deepEqual(new Set(alive), new Set([lucky.id, copy.machine]), "the lucky machine is untouched, and a copy runs");

  // One pass does it once — with the same memory, and with none: a watcher that starts again sees the copy
  // that was put back instead of the machine, and does not put a second one there.
  assert.deepEqual((await once(gateway, controller)).did, []);
  assert.deepEqual((await once(gateway, controller)).did, []);
  assert.deepEqual(new Set((await client.machine.list()).map((machine) => machine.id)), new Set(alive));
});

test("a person says no to two requests of one agent, and it goes back once, to the first of them", async (t) => {
  const { client, controller, store, agent, gateway } = await setUp(t);
  const moments: { effect: string; checkpoint: string }[] = [];
  for (const key of ["one", "two", "three"]) {
    const asked = store.run({ do: "ask", machine: agent.id, key, route: "site", body: `{"of":"${key}"}`, guess: '{"status":"paid"}' });
    assert.ok(asked?.is === "asked");
    moments.push({ effect: asked.effect, checkpoint: (await controller.checkpoint(agent.id)).checkpoint });
  }
  const [one, two, three] = moments as [typeof moments[0], typeof moments[0], typeof moments[0]];
  await gateway.run({ do: "refuse", effect: three.effect, reason: "not this one" });
  await gateway.run({ do: "refuse", effect: two.effect, reason: "nor this one" });
  assert.deepEqual((await gateway.guesses()).rewind.map(({ effect }) => effect), [two.effect], "going back to the first gives up the other too");

  const { did } = await once(gateway, controller);
  assert.equal(did.length, 1);
  assert.match(did[0]!, new RegExp(`^${two.effect} was refused by a person: ${agent.id} went back to ${two.checkpoint} as`));
  const { effects, segments } = await gateway.ledger();
  assert.equal(segments.findLast((segment) => segment.state === "open")!.parent, two.checkpoint);
  assert.equal(effects.find(({ id }) => id === one.effect)!.state, "held", "what it asked for before the first no stays");
  assert.equal((await client.machine.list()).length, 1);
  assert.deepEqual((await once(gateway, controller)).did, [], "and no second time for the other");
});

test("the watcher leaves what nobody can tell alone, for a person decides", async (t) => {
  const { client, controller, store, agent, gateway } = await setUp(t);
  const asked = store.run({ do: "ask", machine: agent.id, key: "k", route: "site", body: "{}", guess: '{"status":"paid"}' });
  assert.ok(asked?.is === "asked");
  const { checkpoint } = await controller.checkpoint(agent.id);
  store.run({ do: "commit", checkpoint, manifest: (await gateway.checkpoint(checkpoint)).manifest });
  store.run({ do: "send", effect: asked.effect });
  store.run({ do: "settle", effect: asked.effect, as: "unknown", answer: "the receiver said nothing we can be sure of" });

  (await once(gateway, controller)).did;
  assert.deepEqual((await client.machine.list()).map((machine) => machine.id), [agent.id], "in doubt, nothing is rewound");
  const { effects } = await gateway.ledger();
  assert.equal(effects[0]!.state, "unknown", "and a person decides, as today");
  await gateway.run({ do: "settle", effect: asked.effect, as: "sent", answer: '202 {"status":"paid"}' });
  assert.equal(store.ledger.effects.get(asked.effect)!.verdict, "wrong", "manual answers obey the same status rule");
});

test("what a machine asks for after a rewind waits for a new review", async (t) => {
  const { controller, store, agent, gateway, socket } = await setUp(t);
  const asked = store.run({ do: "ask", machine: agent.id, key: "k", route: "site", body: "{}", guess: '{"status":"paid"}' });
  assert.ok(asked?.is === "asked");
  const { checkpoint } = await controller.checkpoint(agent.id);
  store.run({ do: "commit", checkpoint, manifest: (await gateway.checkpoint(checkpoint)).manifest });
  store.run({ do: "send", effect: asked.effect });
  store.run({ do: "settle", effect: asked.effect, as: "sent", answer: "200 declined", verdict: "wrong" });

  (await once(gateway, controller)).did;
  const { segments } = await gateway.ledger();
  const copy = segments.findLast((segment) => segment.state === "open")!.machine;
  const again = store.run({ do: "ask", machine: copy, key: "again", route: "site", body: "{}", guess: '{"status":"paid"}' });
  assert.ok(again?.is === "asked");
  const { effects } = await gateway.ledger();
  assert.equal(effects.find((effect) => effect.key === "again")!.state, "held", "it waits for a person to commit");
  assert.throws(() => store.run({ do: "send", effect: again.effect }), /or not the next to send/, "and the ledger refuses to send it: it is not approved");

  // It is reviewed, but the program that got the wrong guess was killed before it had the true answer.
  const { checkpoint: next } = await controller.checkpoint(copy);
  const { manifest } = await gateway.checkpoint(next);
  const cli = spawn(process.execPath, [join(import.meta.dirname, "../src/cli.ts"), "commit", next, manifest], { env: { PATH: process.env["PATH"], UNDO_SOCKET: socket }, stdio: ["ignore", "ignore", "pipe"] });
  let words = "";
  cli.stderr.on("data", (chunk: Buffer) => void (words += String(chunk)));
  assert.equal((await happens(cli, "close"))[0], 1);
  assert.match(words, new RegExp(`^NOT all of it was sent.*undo told ${asked.effect}`), "it does not say that the machine goes back once more");
  assert.deepEqual((await gateway.guesses()).rewind, [], "for it does not");
});

test("the watcher says what it could not take back, as undo back does", async (t) => {
  const { client, controller, store, agent, gateway } = await setUp(t);
  // A wrong guess, committed: the payment company was asked, and said something else than the guess.
  const guessed = store.run({ do: "ask", machine: agent.id, key: "k", route: "site", body: "{}", guess: '{"status":"paid"}' });
  assert.ok(guessed?.is === "asked");
  const { checkpoint: waited } = await controller.checkpoint(agent.id, "waited");
  store.run({ do: "commit", checkpoint: waited, manifest: (await gateway.checkpoint(waited)).manifest });
  store.run({ do: "send", effect: guessed.effect });
  store.run({ do: "settle", effect: guessed.effect, as: "sent", answer: "200 declined", verdict: "wrong" });
  // The watcher has looked, and is slow. Meanwhile a person says that the program needs no rewind, and what it asked
  // for next is committed and leaves.
  const seen = await gateway.guesses();
  store.run({ do: "told", effect: guessed.effect });
  const after = store.run({ do: "ask", machine: agent.id, key: "j", route: "pay", body: '{"euros":9}' });
  assert.ok(after?.is === "asked");
  const { checkpoint: later } = await controller.checkpoint(agent.id, "later");
  store.run({ do: "commit", checkpoint: later, manifest: (await gateway.checkpoint(later)).manifest });
  store.run({ do: "send", effect: after.effect });
  store.run({ do: "settle", effect: after.effect, as: "sent", answer: "200 ok" });

  assert.deepEqual((await gateway.guesses()).rewind, [], "one that looks only now does nothing: the person has decided");
  const { did } = await once({ ...gateway, guesses: async () => seen }, controller);
  assert.equal(did.length, 2, "the rewind, and then the account of what had left");
  assert.match(did[0]!, new RegExp(`^${guessed.effect} was guessed wrong: ${agent.id} went back to ${waited} as`));
  assert.match(did[1]!, new RegExp(`^This could NOT be taken back[\\s\\S]*${after.effect}[\\s\\S]*sent`), "the one that had already left is named, as undo back names it");
  // The undo gave up a segment that had been committed: the account is exactly what makes that honest.
  const { segments } = await gateway.ledger();
  assert.equal(segments.find((segment) => segment.id === later)!.state, "void", "a committed segment was given up by the undo");
  const copy = segments.findLast((segment) => segment.state === "open")!;
  assert.equal(copy.parent, waited);
  assert.deepEqual(new Set((await client.machine.list()).map((each) => each.id)), new Set([copy.machine]));
  assert.deepEqual((await once(gateway, controller)).did, [], "and one pass does it once");
});

test("the watcher and a hand undo racing make one copy, and whoever binds second is told there is one", async (t) => {
  const { client, controller, store, agent, gateway, said } = await setUp(t);
  const guessed = store.run({ do: "ask", machine: agent.id, key: "k", route: "site", body: "{}", guess: '{"status":"paid"}' });
  assert.ok(guessed?.is === "asked");
  const { checkpoint } = await controller.checkpoint(agent.id);
  store.run({ do: "commit", checkpoint, manifest: (await gateway.checkpoint(checkpoint)).manifest });
  store.run({ do: "send", effect: guessed.effect });
  store.run({ do: "settle", effect: guessed.effect, as: "sent", answer: "200 declined", verdict: "wrong" });

  // Both look before either has made its copy: the race between a pass of the watcher and a hand undo.
  const real = client.machine.list.bind(client.machine);
  let looks = 0;
  t.mock.method(client.machine, "list", async (options?: { labels?: Record<string, string> }) => {
    if (options?.labels?.[INSTEAD_OF] !== undefined && looks++ < 2) return [];
    return real(options as never);
  });

  const [byHand, byWatcher] = await Promise.allSettled([controller.undo(agent.id, checkpoint), once(gateway, controller)]);
  assert.equal(looks, 2, "both looked, and each saw nothing");
  // Whoever bound second is told there is one already: the hand undo in its error, the watcher in its log.
  const told = [
    ...(byHand.status === "rejected" ? [String(byHand.reason).replace(/^Error: /, "")] : []),
    ...said,
  ].find((text) => text.includes("already"));
  assert.ok(told, "the loser was told there is a copy already");

  // Exactly one copy runs, on a branch of its own, and the ledger itself says who was put back instead of whom.
  const alive = (await client.machine.list()).map((each) => each.id);
  assert.equal(alive.length, 1, "one copy, whoever won the race");
  const { segments } = await gateway.ledger();
  const copy = segments.findLast((segment) => segment.state === "open")!;
  assert.equal(copy.parent, checkpoint);
  assert.equal(copy.insteadOf, agent.id);
  assert.deepEqual(alive, [copy.machine]);
  assert.deepEqual((await once(gateway, controller)).did, [], "and no pass after the race makes another");
  assert.deepEqual((await client.machine.list()).map((each) => each.id), alive);
});

/** A guess that the watcher saves the machine for, committed, and then known to be wrong. */
async function guessedWrong({ store, controller, gateway, agent }: Awaited<ReturnType<typeof setUp>>, settle = true) {
  const asked = store.run({ do: "ask", machine: agent.id, key: "k", route: "site", body: "{}", guess: '{"status":"paid"}' });
  assert.ok(asked?.is === "asked");
  const { did } = await once(gateway, controller);
  assert.equal(did.length, 1);
  assert.match(did[0]!, new RegExp(`^${agent.id} was saved as cp_\\d+ while a program waited`));
  assert.deepEqual((await once(gateway, controller)).did, [], "one save for one guess");
  const { segments } = await gateway.ledger();
  const checkpoint = segments.find(({ state }) => state === "sealed")!.id;
  const wrong = (): void => {
    store.run({ do: "send", effect: asked.effect });
    store.run({ do: "settle", effect: asked.effect, as: "rejected", answer: "402 declined", verdict: "wrong" });
  };
  if (settle) {
    store.run({ do: "commit", checkpoint, manifest: asked.effect });
    wrong();
  }
  return { effect: asked.effect, checkpoint, wrong };
}

test("the watcher saves a machine whose program waits, and nobody has to", async (t) => {
  const all = await setUp(t);
  const { effect, checkpoint } = await guessedWrong(all);
  const { did } = await once(all.gateway, all.controller);
  assert.match(did[0]!, new RegExp(`^${effect} was guessed wrong: ${all.agent.id} went back to ${checkpoint} as`));
});

test("the copy that was kept believes the guess too, and goes back in place of the machine that asked", async (t) => {
  const all = await setUp(t);
  const { client, controller, store, agent, gateway } = all;
  const { effect, checkpoint, wrong } = await guessedWrong(all, false);
  // The program went on with the guess. Then the machine was copied, and the copy is the one that a person keeps.
  const { checkpoint: later } = await controller.checkpoint(agent.id, "later");
  const copy = await controller.fork(later);
  store.run({ do: "ask", machine: copy.id, key: "ship", route: "site", body: "{}" });
  const { checkpoint: kept } = await controller.checkpoint(copy.id, "kept");
  store.run({ do: "commit", checkpoint: kept, manifest: (await gateway.checkpoint(kept)).manifest });
  wrong();
  const { did } = await once(gateway, controller);
  assert.match(did[0]!, new RegExp(`^${effect} was guessed wrong: ${copy.id} went back to ${checkpoint} as`));
  const { effects, segments } = await gateway.ledger();
  assert.equal(effects.find(({ key }) => key === "ship")!.state, "discarded", "what it asked for on the guess is gone");
  const open = segments.filter(({ state }) => state === "open");
  assert.deepEqual(open.map(({ parent, insteadOf }) => [parent, insteadOf]), [[checkpoint, copy.id]]);
  assert.ok((await client.machine.list()).some(({ id }) => id === open[0]!.machine));
  assert.deepEqual((await once(gateway, controller)).did, []);
});

test("a watcher killed in the middle of a rewind leaves nothing undone: the next one finishes it", async (t) => {
  const all = await setUp(t);
  const { client, controller, store, agent, gateway } = all;
  const { checkpoint } = await guessedWrong(all);
  // Right after the fence: the ledger has given the machine up, and none has taken its place.
  store.run({ do: "undo", machine: agent.id, checkpoint });
  assert.equal((await once(gateway, controller)).did.length, 1);
  const [only, ...others] = await client.machine.list();
  assert.deepEqual(others, []);
  assert.equal((await gateway.ledger()).segments.find(({ state }) => state === "open")!.machine, only!.id);
  assert.deepEqual((await once(gateway, controller)).did, []);
});

test("a person's checkpoint waits for the watcher's, and takes over a gate that one cut short left closed", async (t) => {
  const { client, controller, store, agent, gateway } = await setUp(t);
  const both = await Promise.all([controller.checkpoint(agent.id, "one"), controller.checkpoint(agent.id, "two")]);
  assert.equal(new Set(both.map(({ checkpoint }) => checkpoint)).size, 2, "both are saved, one after the other");
  store.run({ do: "close-gate", machine: agent.id });
  const { ms } = await new Controller(client, gateway, { takeOver: 300 }).checkpoint(agent.id, "after a crash");
  assert.ok(ms >= 300, "it gives the other one time first");
});

test("a machine that cannot be saved does not keep the watcher from the others", async (t) => {
  const { client, controller, store, agent, gateway, said } = await setUp(t);
  const other = await controller.start({ name: "other", image: "docker.io/library/busybox:1.37" });
  for (const machine of [agent.id, other.id]) store.run({ do: "ask", machine, key: "k", route: "site", body: "{}", guess: "paid" });
  await client.machine.stop(agent, { force: true, wait: true });
  await client.machine.remove(agent.id as MachineId);
  const did: string[] = [];
  const watcher = new Watcher(gateway, controller, (line) => did.push(line));
  await Promise.all(await watcher.look());
  assert.equal(did.length, 1);
  assert.match(did[0]!, new RegExp(`^${other.id} was saved`));
  assert.ok(said.some((line) => line.startsWith(`machine ${agent.id} was not saved`)));
  assert.deepEqual(await watcher.look(), [], "it is not tried again at once");
});

test("a watcher that waits for one machine goes on with the others", async (t) => {
  const { controller, store, agent, gateway } = await setUp(t);
  const other = await controller.start({ name: "other", image: "docker.io/library/busybox:1.37" });
  store.run({ do: "ask", machine: agent.id, key: "k", route: "site", body: "{}", guess: "paid" });
  // Its gate is held by a checkpoint that takes long.
  store.run({ do: "close-gate", machine: agent.id });
  const did: string[] = [];
  const patient = new Watcher(gateway, controller, (line) => did.push(line));
  const [waits] = await patient.look();
  assert.ok(waits);
  store.run({ do: "ask", machine: other.id, key: "k", route: "site", body: "{}", guess: "paid" });
  const [saves, ...more] = await patient.look();
  assert.deepEqual(more, [], "and what is under way is not begun twice");
  await saves;
  assert.match(did[0]!, new RegExp(`^${other.id} was saved`));
  store.run({ do: "open-gate", machine: agent.id, ticket: store.ledger.gated.get(agent.id)! });
  await waits;
  assert.equal(did.length, 2);
});

test("an undo that was cut short after its machine was bound is finished by the watcher", async (t) => {
  const all = await setUp(t);
  const { client, controller, store, agent, gateway, ran } = all;
  const { checkpoint } = await guessedWrong(all);
  // Cut short between the bind and the closing of the dead connections: the relay there would wait for ever.
  const cut = t.mock.method(client.machine, "until", async () => { throw new Error("killed here"); });
  assert.deepEqual((await once(gateway, controller)).did, []);
  cut.mock.restore();
  const copy = (await gateway.ledger()).segments.find(({ state }) => state === "open")!;
  assert.equal(copy.insteadOf, agent.id);
  assert.equal(copy.parent, checkpoint);
  assert.ok(!ran.some((line) => line.startsWith(`${copy.machine} /etc/undo/cut`)));

  assert.deepEqual((await once(gateway, controller)).did, [], "whoever makes it may still be at it");
  assert.match((await once(gateway, controller, 0)).did[0]!, new RegExp(`^${copy.machine} took the place of ${agent.id}`));
  assert.ok(ran.some((line) => line.startsWith(`${copy.machine} /etc/undo/cut`)), "its dead connections are closed");
  assert.deepEqual((await client.machine.list()).map(({ id }) => id), [copy.machine], "and the old machine is gone");
  assert.deepEqual((await gateway.guesses()).finish, []);
  assert.equal(store.ledger.segments.get(copy.id)!.restored, true);
});

test("one line that was undone gets one machine, whichever of its copies the undo was begun for", async (t) => {
  const { controller, store, agent } = await setUp(t);
  const { checkpoint } = await controller.checkpoint(agent.id);
  const { checkpoint: later } = await controller.checkpoint(agent.id);
  const copy = await controller.fork(later);
  store.run({ do: "undo", machine: agent.id, checkpoint });
  store.run({ do: "bind", checkpoint, machine: "one", insteadOf: copy.id });
  assert.throws(() => store.run({ do: "bind", checkpoint, machine: "two", insteadOf: agent.id }), /runs already: one/);
  // A copy from the checkpoint itself is a line of its own, and its undo is too.
  const beside = await controller.fork(checkpoint);
  store.run({ do: "undo", machine: beside.id, checkpoint });
  store.run({ do: "bind", checkpoint, machine: "three", insteadOf: beside.id });
});

test("an old machine that could not be removed is removed later, and nobody waits for it", async (t) => {
  const all = await setUp(t);
  const { client, controller, store, agent, gateway } = all;
  await guessedWrong(all);
  const stuck = t.mock.method(client.machine, "stop", async () => { throw new Error("not now"); });
  assert.deepEqual((await once(gateway, controller)).did, []);
  assert.equal((await client.machine.list()).length, 2, "both run");
  const copy = store.ledger.segments.get([...store.ledger.open.values()].at(-1)!)!;
  assert.deepEqual((await gateway.guesses()).finish, [{ machine: copy.machine, insteadOf: agent.id }]);
  // Meanwhile a program in the new machine waits for a guess.
  store.run({ do: "ask", machine: copy.machine, key: "next", route: "site", body: "{}", guess: "paid" });
  assert.match((await once(gateway, controller)).did[0]!, new RegExp(`^${copy.machine} was saved`));
  stuck.mock.restore();
  await once(gateway, controller, 0);
  assert.deepEqual((await client.machine.list()).map(({ id }) => id), [copy.machine]);
  assert.deepEqual(await gateway.guesses(), { save: [], rewind: [], finish: [], gated: [] });
});

test("the watcher leaves the last room in the storage pool to a person, and a full pool is said and not waited for", async (t) => {
  const { client, controller, store, agent, gateway, said } = await setUp(t);
  const totals = await client.cluster.totals();
  const GIB = 2 ** 30, SAVE = 200 * 2 ** 20;
  // Of 60 GiB virtax keeps 30 in reserve, and of 200 GiB it keeps 64.
  let room = 3, pool = 60;
  t.mock.method(client.cluster, "totals", async () => ({ ...totals, pool: pool * GIB, poolUsed: (pool - Math.min(pool / 2, 64)) * GIB - room * SAVE }));
  store.run({ do: "ask", machine: agent.id, key: "k", route: "site", body: "{}", guess: "paid" });
  assert.deepEqual((await once(gateway, controller)).did, []);
  assert.match(said.join("\n"), /room for 3 more saves, and the last ones are for a person.*undo clean/);
  // Long before it is full, every save says so loudly, and names `undo clean`.
  assert.match(said.join("\n"), /about 3 more saves.*undo clean.*makes room/);
  // What the program asked for can still be reviewed and sent.
  for (; room > 0; room--) assert.equal((await controller.checkpoint(agent.id)).savesLeft, room - 1);
  await assert.rejects(controller.checkpoint(agent.id), /room for 0 more saves.*undo clean/);
  assert.deepEqual([...store.ledger.gated], [], "and the machine goes on");
  pool = 200; room = 4;
  assert.equal((await controller.checkpoint(agent.id, "guess")).savesLeft, 3);
  // Two at once: the pool's figures do not show the first yet.
  const other = await controller.fork([...store.ledger.segments.values()].find(({ state }) => state === "sealed")!.id);
  const both = await Promise.allSettled([agent.id, other.id].map((id) => controller.checkpoint(id, "guess")));
  assert.deepEqual(both.map(({ status }) => status).sort(), ["fulfilled", "rejected"], "and the last three are still for the person");
});

test("a pool that is nearly full is said loudly on every save, and the save happens", async (t) => {
  const { client, controller, agent, said } = await setUp(t);
  const totals = await client.cluster.totals();
  const GIB = 2 ** 30, SAVE = 200 * 2 ** 20;
  // Of 60 GiB virtax keeps 30 in reserve, and of 200 GiB it keeps 64. Four saves are left, and the save happens.
  t.mock.method(client.cluster, "totals", async () => ({ ...totals, pool: 60 * GIB, poolUsed: (60 - Math.min(30, 64)) * GIB - 4 * SAVE }));
  const { checkpoint, savesLeft } = await controller.checkpoint(agent.id);
  assert.equal(savesLeft, 3);
  assert.match(said.join("\n"), /about 4 more saves.*undo clean.*makes room/);
  assert.ok(checkpoint, "the save happened, and is not waited for in silence");
});

test("a machine is saved once at its start, and nothing of that is left", async (t) => {
  const { client, controller, store } = await setUp(t);
  const capture = t.mock.method(client.machine, "capture");
  const { id } = await controller.start({ name: "new", image: "agent" });
  assert.deepEqual(capture.mock.calls.map(({ arguments: [of] }) => of as string), [id]);
  assert.deepEqual(await client.point.list(), []);
  assert.ok([...store.ledger.segments.values()].every(({ state }) => state === "open"), "the ledger does not know of it");
});

test("a first save that could not be removed is said, and goes with the next clean", async (t) => {
  const { client, controller } = await setUp(t);
  const said = t.mock.method(console, "error", () => undefined);
  const remove = t.mock.method(client.point, "remove", async () => { throw new Error("virtax is not there"); });
  const { id } = await controller.start({ name: "new", image: "docker.io/library/busybox:1.37" });
  assert.equal((await client.point.list()).length, 1);
  assert.match(said.mock.calls.map(({ arguments: [line] }) => String(line)).join("\n"), new RegExp(`a save of ${id} that nobody needs may still be there: virtax is not there. .undo clean. removes it`));
  remove.mock.restore();
  assert.deepEqual(await controller.clean(), { machines: [], checkpoints: [] });
  assert.deepEqual(await client.point.list(), []);
});

test("a first save that takes too long is given up, and the machine starts", async (t) => {
  const { client, gateway } = await setUp(t);
  const said = t.mock.method(console, "error", () => undefined);
  t.mock.method(client, "waitForReady", () => new Promise<never>(() => undefined));
  const machine = await new Controller(client, gateway, { patience: 50 }).start({ name: "slow", image: "docker.io/library/busybox:1.37" });
  assert.equal((await client.machine.get(machine)).phase, "running");
  assert.match(said.mock.calls.map(({ arguments: [line] }) => String(line)).join("\n"), /will be a slow one: virtax was not done/);
  assert.deepEqual(await client.point.list(), []);
});

test("a machine starts also when that first save fails, or when the pool has no room for it", async (t) => {
  const { client, controller } = await setUp(t);
  const said = t.mock.method(console, "error", () => undefined);
  const capture = t.mock.method(client.machine, "capture", async () => { throw new Error("virtax cannot do this now"); });
  const one = await controller.start({ name: "one", image: "agent" });
  assert.equal((await client.machine.get(one)).phase, "running");
  assert.match(said.mock.calls.map(({ arguments: [line] }) => String(line)).join("\n"), /^[^\n]*will be a slow one: virtax cannot do this now$/);
  const before = capture.mock.callCount();
  const totals = await client.cluster.totals();
  t.mock.method(client.cluster, "totals", async () => ({ ...totals, pool: 60 * 2 ** 30, poolUsed: 30 * 2 ** 30 - 3 * 200 * 2 ** 20 }));
  await controller.start({ name: "two", image: "agent" });
  assert.equal(capture.mock.callCount(), before, "the last room is for a person");
});

test("a machine can be saved more often than its memory once had layers", async (t) => {
  const { controller, agent } = await setUp(t);
  for (let n = 1; n <= 70; n++) await controller.checkpoint(agent.id, "guess");
});

test("an image that its registry does not give is not waited for in silence, and leaves nothing behind", async (t) => {
  const { client, gateway, said } = await setUp(t);
  const before = { disks: (await client.disk.list()).length, networks: (await client.network.list()).length, machines: (await client.machine.list()).length };
  // As virtax does it: it asks the registry again and again, and says so on the disk only.
  const get = client.disk.get.bind(client.disk);
  t.mock.method(client.disk, "get", async (disk: Parameters<typeof get>[0]) => ({ ...(await get(disk)), ready: false, waiting: "TOOMANYREQUESTS: You have reached your pull rate limit" }));
  t.mock.method(client.image, "oci", async (_: unknown, { signal }: { signal: AbortSignal }) => new Promise((_done, no) => signal.addEventListener("abort", () => no(signal.reason as Error))));
  const start = new Controller(client, gateway, { patience: 20, glance: 50 }).start({ name: "late", image: "docker.io/library/python:3.13" });
  await assert.rejects(start, (error: Error) => error instanceof NoImage && /virtax was not done with fetching docker\.io\/library\/python:3\.13 after 1\.8 s.*TOOMANYREQUESTS/.test(error.message));
  assert.equal(said.filter((line) => line === "docker.io/library/python:3.13 is not here yet: TOOMANYREQUESTS: You have reached your pull rate limit").length, 1, "it is said once, while one waits");
  assert.deepEqual({ disks: (await client.disk.list()).length, networks: (await client.network.list()).length, machines: (await client.machine.list()).length }, before);
});

test("virtax that does not answer is not waited for in silence, and the machine can go on", async (t) => {
  const { client, store, agent, gateway } = await setUp(t);
  const controller = new Controller(client, gateway, { patience: 50 });
  // It hears nothing, not even that the wait was given up.
  const never = (): Promise<never> => new Promise(() => undefined);
  const ready = t.mock.method(client, "waitForReady", never);
  const totals = t.mock.method(client.cluster, "totals", never);
  await assert.rejects(controller.checkpoint(agent.id), /virtax was not done with saving mch_\w+ after 0\.2 s/);
  store.run({ do: "ask", machine: agent.id, key: "k", route: "pay", body: "{}" });
  assert.deepEqual(await client.point.list(), [], "the save that nobody waits for any more is not kept");
  ready.mock.restore();
  totals.mock.restore();
  const { checkpoint } = await controller.checkpoint(agent.id);
  t.mock.method(client.machine, "stop", never);
  await assert.rejects(controller.undo(agent.id, checkpoint), /virtax was not done with stopping mch_/);
  assert.equal((await gateway.guesses()).finish.length, 1, "the watcher will finish it");
});

test("a save that needs longer than the watcher waits is waited for longer the next time", async (t) => {
  const { client, store, agent, gateway, said } = await setUp(t);
  const controller = new Controller(client, gateway, { patience: 200 });
  // A slow disk: each save takes 300 ms, however often it is begun again.
  const { waitForReady } = client;
  const slow = async (...asked: Parameters<typeof waitForReady>): Promise<unknown> => (await sleep(300), waitForReady.apply(client, asked));
  t.mock.method(client, "waitForReady", slow as typeof waitForReady);
  store.run({ do: "ask", machine: agent.id, key: "k", route: "site", body: "{}", guess: "paid" });
  const did: string[] = [];
  const watcher = new Watcher(gateway, controller, (line) => did.push(line));
  await Promise.all(await watcher.look());
  assert.deepEqual(did, []);
  assert.match(said.at(-1)!, /was not done with saving mch_\w+ after 0\.2 s/);
  await sleep(1_100);
  await Promise.all(await watcher.look());
  assert.match(did[0] ?? said.at(-1)!, new RegExp(`^${agent.id} was saved`));
  assert.equal((await client.point.list()).length, 1, "and the save that was given up is not kept");
  await controller.checkpoint(agent.id, "a person's");
});

test("an old machine is removed also when the one put in its place was put back itself", async (t) => {
  const { client, controller, store, agent, gateway } = await setUp(t);
  const { checkpoint } = await controller.checkpoint(agent.id);
  const stuck = t.mock.method(client.machine, "stop", async () => { throw new Error("not now"); });
  await assert.rejects(controller.undo(agent.id, checkpoint), /not now/);
  const second = [...store.ledger.open.keys()].at(-1)!;
  const later = await controller.checkpoint(second);
  stuck.mock.restore();
  const { machine } = await controller.undo(second, later.checkpoint);
  assert.deepEqual((await gateway.guesses()).finish, [{ machine: second, insteadOf: agent.id }]);
  await once(gateway, controller, 0);
  assert.deepEqual((await gateway.guesses()).finish, []);
  assert.deepEqual((await client.machine.list()).map(({ id }) => id), [machine.id]);
});

test("clean waits for a capture's ticket to expire and then collects only the unsealed point", async (t) => {
  const { client, controller, gateway, store, agent } = await setUp(t);
  const { checkpoint } = await controller.checkpoint(agent.id);
  const kept = store.ledger.segments.get(checkpoint)!.point;
  const interrupted = new Controller(client, gateway, { at(step) {
    if (step === "checkpoint-captured") throw new Error("interrupted before seal");
  } });
  await assert.rejects(interrupted.checkpoint(agent.id), /interrupted before seal/);
  await controller.clean();
  assert.equal((await client.point.list()).length, 2, "a live capture could still seal");
  store.run({ do: "open-gate", machine: agent.id, ticket: store.ledger.gated.get(agent.id)! });
  const orphan = (await client.point.list()).map(({ id }): string => id).find((id) => id !== kept);
  assert.deepEqual(await controller.clean(), { machines: [], checkpoints: [orphan] }, "and it says what it removed");
  assert.deepEqual((await client.point.list()).map(({ id }) => id), [kept]);
});

test("a save whose machine is undone meanwhile leaves nothing in the pool", async (t) => {
  const { client, controller, gateway, store, agent } = await setUp(t);
  const { checkpoint } = await controller.checkpoint(agent.id);
  const kept = store.ledger.segments.get(checkpoint)!.point;
  const slow = new Controller(client, gateway, { at(step) {
    if (step === "checkpoint-captured") store.run({ do: "undo", machine: agent.id, checkpoint });
  } });
  await assert.rejects(slow.checkpoint(agent.id), /the gateway refused/);
  assert.deepEqual((await client.point.list()).map(({ id }) => id), [kept]);
});

test("what was cut short is found: an old network goes, and a machine or a disk is only named", async (t) => {
  const { client, controller, gateway, agent } = await setUp(t);
  const { checkpoint } = await controller.checkpoint(agent.id);
  const nothing = { networks: [], machines: [], disks: [] };
  assert.deepEqual(await controller.leftBehind(), nothing, "what runs, and what a save needs, is not left over");

  const cut = (step: string): Controller => new Controller(client, gateway, { at(now) { if (now === step) throw new Error("cut short"); } });
  await assert.rejects(cut("undo-networked").fork(checkpoint), /cut short/);
  assert.deepEqual(await controller.leftBehind(), nothing, "a copy may be under way, and needs its network");
  const old = new Controller(client, gateway, { abandoned: 0 });
  assert.equal((await old.leftBehind()).networks.length, 1);
  assert.equal((await client.network.list()).length, 1, "the agent keeps its own");

  await assert.rejects(cut("undo-created").fork(checkpoint), /cut short/);
  const lost = (await client.machine.list()).map(({ id }) => id).find((id) => id !== agent.id)!;
  const disk = await client.disk.fromImage("docker.io/library/busybox:1.37", { labels: { "undo-for-agents": "disk" } });
  await client.disk.fromImage("docker.io/library/busybox:1.37"); // somebody else's
  await client.network.create({ name: "somebody else's" });
  assert.deepEqual(await old.leftBehind(), { networks: [], machines: [lost], disks: [disk.id] });
  assert.equal((await client.machine.list()).length, 2, "it is not removed: it may hold somebody's work");
  await client.disk.get(disk);
});
