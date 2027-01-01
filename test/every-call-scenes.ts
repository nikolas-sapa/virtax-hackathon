// What we do with virtax, one scene for each thing, and what must be true after any of it was broken.
//
// virtax is its own in-memory control plane here. The gateway's ledger, the controller and the watcher are the real ones.
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { type Client, GiB, type MachineId, connect } from "virtax";
import { type Control, control } from "virtax/testing";
import { Controller } from "../src/controller.ts";
import { operatorsDoor } from "../src/gateway.ts";
import { type Operator, operator } from "../src/operator.ts";
import { Sender } from "../src/sender.ts";
import { Store } from "../src/store.ts";
import { Watcher } from "../src/watcher.ts";
import { Process, WAYS, type Way } from "./every-call.ts";

const IMAGE = "docker.io/library/busybox:1.37";
const BUNDLE = "/etc/ssl/certs/ca-certificates.crt";
/** While a call is broken, no wait of ours that has an end lasts longer than this. */
const LONGEST_MS = 120;
/** And after this long with nothing done, our process waits for ever: the person presses Ctrl-C. */
const QUIET_MS = 300;
/** Whoever is left with a closed gate takes it over at once. Anything that is left behind counts as old. */
const SETTINGS = { takeOver: 30, glance: 5, abandoned: 0 };

interface World { client: Client; gateway: Operator; store: Store; cluster: Control; agent: string; first: string; second: string; removed?: string }
type Act = (controller: Controller, world: World, process: Process) => Promise<unknown>;
interface Scene {
  /** The agent's machine has a second disk. Ours never do, but a person can add one. */
  disk?: true;
  /** What has happened already, without any trouble. */
  before?: (world: World, controller: Controller) => Promise<unknown>;
  act: Act;
  /** Whether the person says the same words again after they failed. Otherwise the watcher has to do it, or nobody. */
  again: boolean;
  /** Something else that goes wrong in the same process: some of our calls only tidy up after a failure. */
  too?: Record<string, () => Promise<never>>;
  at?: (step: string, world: World) => void;
  /** What somebody else does in the end, without any trouble. */
  others?: Act;
  /** What became of what the agent asked for after its first save, when all is over. */
  late: "held" | "discarded" | "sent";
  /** How many machines must run at the end, when that is always the same. */
  machines?: number;
  /** The machine that was put back must be gone before anybody cleans up. So it is too when one goes on from the first save, below. */
  gone?: true;
  /** One machine runs at the end, and it goes on from the first save. */
  back?: true;
}

const no = (why: string, after = 0) => async (): Promise<never> => {
  await sleep(after);
  throw new Error(why);
};
const guess = { do: "ask", key: "guessed", route: "site", body: "{}", guess: '{"status":"paid"}' } as const;
/** The watcher, until it has nothing to do any more, and `times` looks at most. */
const looks = async (client: Client, gateway: Operator, times = 1): Promise<void> => {
  const watcher = new Watcher(gateway, new Controller(client, gateway, SETTINGS), () => undefined, 0, SETTINGS.takeOver);
  for (let n = 0; n < times; n++) {
    if (n) await sleep(SETTINGS.takeOver + 5);
    await Promise.all(await watcher.look());
    if (Object.values(await gateway.guesses()).every((left) => !left.length)) return;
  }
};
const cutShortAt = (step: string): NonNullable<Scene["before"]> => async ({ client, gateway, agent, first }) => {
  await assert.rejects(new Controller(client, gateway, { ...SETTINGS, at: (now) => { if (now === step) throw new Error("cut short"); } }).undo(agent, first), /cut short/);
};
/** A guess that the agent was saved for, that was sent, and that the bank then refused. */
async function wrongGuess({ store, gateway, agent }: World, controller: Controller, copied = false): Promise<void> {
  const asked = store.run({ ...guess, machine: agent });
  assert.ok(asked?.is === "asked");
  const { checkpoint } = await controller.checkpoint(agent, "guess");
  if (copied) await controller.fork((await controller.checkpoint(agent, "later")).checkpoint);
  store.run({ do: "commit", checkpoint, manifest: (await gateway.checkpoint(checkpoint)).manifest });
  for (const { id } of [...store.ledger.effects.values()].filter(({ state }) => state === "approved")) {
    store.run({ do: "send", effect: id });
    store.run(id === asked.effect ? { do: "settle", effect: id, as: "rejected", answer: "402 declined", verdict: "wrong" } : { do: "settle", effect: id, as: "sent", answer: "200 ok" });
  }
}
const goBack: Act = (controller, { agent, first }) => controller.undo(agent, first);

export const SCENES: Record<string, Scene> = {
  "start": { act: (c) => c.start({ name: "new", image: IMAGE }), again: true, late: "held" },
  "start in a group": { act: (c) => c.start({ name: "new", image: IMAGE, as: "front.internal" }), again: true, late: "held" },
  "start, and the image does not come": { act: (c) => c.start({ name: "new", image: IMAGE }), again: false, too: { "image.oci": no("no such image", 30) }, late: "held" },
  "checkpoint": { act: (c, { agent }) => c.checkpoint(agent, "mine"), again: true, late: "held" },
  "checkpoint, and the save never gets ready": { act: (c, { agent }) => c.checkpoint(agent, "mine"), again: true, too: { waitForReady: no("not ready") }, late: "held" },
  "checkpoint, and somebody undoes the machine meanwhile": {
    act: (c, { agent }) => c.checkpoint(agent, "mine"), again: false, late: "discarded", back: true,
    at: (step, { store, agent, first }) => { if (step === "checkpoint-captured") store.run({ do: "undo", machine: agent, checkpoint: first }); },
    // Whoever undoes it goes on with that. When our save did not get so far, they begin it now.
    others: (c, { agent, first }) => c.undo(agent, first),
  },
  "undo": { act: goBack, again: true, late: "discarded", back: true },
  "undo of a machine with a second disk": { disk: true, act: goBack, again: true, late: "discarded", back: true },
  "undo, after one that was killed before it had a machine": { before: cutShortAt("undo-networked"), act: goBack, again: true, late: "discarded", back: true },
  "undo, after such a one, and its network does not go": { before: cutShortAt("undo-networked"), act: goBack, again: true, too: { "network.remove": no("not now") }, late: "discarded", back: true },
  "undo, and the old machine does not go": { act: goBack, again: true, too: { "machine.remove": no("not now") }, late: "discarded", back: true },
  "forget a machine of a group that was removed": {
    before: async (world, c) => {
      const { id } = await c.start({ name: "front", image: IMAGE, as: "front.internal" });
      await world.client.machine.stop(id, { force: true, wait: true });
      await world.client.machine.remove(id, { disks: "all" });
      world.removed = id;
    },
    act: (c, { removed }) => c.forget(removed!), again: true, late: "held", machines: 1,
  },
  "fork": { act: (c, { second }) => c.fork(second), again: true, late: "held" },
  "clean": {
    before: async ({ client, gateway, store, agent, first }, c) => {
      const loser = await c.fork(first);
      await c.checkpoint(loser.id);
      const { machine } = await c.undo(agent, first);
      store.run({ do: "undo", machine: loser.id, checkpoint: first });
      // A network that a copy was killed before it had a machine for.
      await assert.rejects(new Controller(client, gateway, { ...SETTINGS, at: (now) => { if (now === "undo-networked") throw new Error("cut short"); } }).fork(first), /cut short/);
      // The save of a start and that of a checkpoint, both killed.
      for (const labels of [{ "undo-for-agents": "first-save" }, { "undo-for-agents": "point", "undo-ticket": "old", "undo-owner": machine.id }])
        await client.waitForReady(await client.machine.capture(machine, { labels }));
    },
    act: async (c) => [await c.clean(), await c.leftBehind()], again: true, late: "discarded", back: true,
  },
  "the watcher saves a machine for a guess": {
    before: async ({ store, agent }) => void store.run({ ...guess, machine: agent }),
    act: (_, __, { client, gateway }) => looks(client, gateway), again: false, late: "held",
  },
  "the watcher puts a machine back": { before: (world, c) => wrongGuess(world, c), act: (_, __, { client, gateway }) => looks(client, gateway), again: false, late: "sent", machines: 1, gone: true },
  "the watcher puts a machine back that was copied": { before: (world, c) => wrongGuess(world, c, true), act: (_, __, { client, gateway }) => looks(client, gateway), again: false, late: "sent", machines: 1 },
  "the watcher finishes an undo": { before: cutShortAt("undo-restored"), act: (_, __, { client, gateway }) => looks(client, gateway), again: false, late: "discarded", back: true },
};


async function begin(scene: Scene): Promise<World & { close: () => Promise<void> }> {
  const home = mkdtempSync(join(tmpdir(), "undo-"));
  const cluster = await control({ exec: () => ({ output: "0\n" }) });
  const client = await connect({ endpoint: "api.virtax.example", apiKey: "test" });
  const store = new Store(join(home, "ledger.db"));
  const guest = { address: "10.64.255.200", sites: ["a.example"], ca: "OUR CA\n", cut: Buffer.from("the program").toString("base64"), relay: { script: "the relay", cert: "CERT", key: "KEY" }, group: ["front.internal"] };
  const server = createServer(operatorsDoor(store, new Sender(store, {}), guest));
  await new Promise<void>((done) => server.listen(join(home, "operator.sock"), done));
  const gateway = operator(join(home, "operator.sock"));
  const calm = new Controller(client, gateway, SETTINGS);
  const agent = (await calm.start({ name: "agent", image: IMAGE })).id;
  if (scene.disk) await client.machine.addBlock(agent, { disk: await client.disk.create({ size: GiB(1), labels: { mine: "yes" } }) });
  store.run({ do: "ask", machine: agent, key: "early", route: "pay", body: "{}" });
  const { checkpoint: first } = await calm.checkpoint(agent, "first");
  store.run({ do: "ask", machine: agent, key: "late", route: "pay", body: "{}" });
  const { checkpoint: second } = await calm.checkpoint(agent, "second");
  const world: World = { client, gateway, store, cluster, agent, first, second };
  await scene.before?.(world, calm);
  return Object.assign(world, { close: async () => {
    server.close();
    await client.close();
    await cluster.close();
    store.close();
    rmSync(home, { recursive: true });
  } });
}

/** Everything that is wrong when nobody does anything any more. `named`: what `undo clean` said that it found and did not remove. */
async function wrongIn({ client, gateway, store, first }: World, scene: Scene, named: readonly string[]): Promise<string[]> {
  const bad: string[] = [];
  const [machines, networks, points, disks] = [await client.machine.list(), await client.network.list(), await client.point.list(), await client.disk.list({ unused: true })];
  const { segments } = await gateway.ledger();
  const open = segments.filter(({ state }) => state === "open");

  // The machines and the ledger tell the same.
  for (const { machine } of open) if (!machines.some(({ id, phase }) => id === machine && phase === "running")) bad.push(`${machine} has an open history and does not run`);
  for (const { id } of machines) if (!open.some(({ machine }) => machine === id) && !named.includes(id)) bad.push(`${id} is in no history, and nobody is told`);
  for (const { point, id } of segments.filter(({ state }) => state === "sealed")) if (!points.some((each) => each.id === point)) bad.push(`the save of ${id} is gone`);
  // Nothing is left over in silence.
  for (const { id } of points) if (!segments.some(({ state, point }) => state === "sealed" && point === id)) bad.push(`the save ${id} is in no history`);
  const used = new Set(machines.flatMap(({ devices }) => devices.flatMap((device) => (device.kind === "net" ? [device.network as string] : []))));
  for (const { id } of networks) if (!used.has(id)) bad.push(`no machine is on the network ${id}`);
  const saved = new Set(points.flatMap((point): string[] => Object.values(point.disks)));
  for (const { id } of disks) if (!saved.has(id) && !named.includes(id)) bad.push(`nothing uses the disk ${id}, and nobody is told`);
  // And nobody is told to remove what is needed.
  for (const id of named) if (saved.has(id) || open.some(({ machine }) => machine === id)) bad.push(`${id} is needed, and was called left over`);
  // Nobody waits for something that will not come.
  if (store.ledger.gated.size) bad.push("a gate stays closed");
  for (const [what, left] of Object.entries(await gateway.guesses())) if (left.length) bad.push(`still to do, and not done: ${what}`);
  // What the agent asked for is where it belongs: nothing was lost, and nothing left that nobody had approved.
  const state = (key: string): string[] => [...store.ledger.effects.values()].filter((effect) => effect.key === key).map((effect) => effect.state);
  assert.equal(state("early").length, 1);
  const early = scene.late === "sent" ? "sent" : "held";
  if (state("early")[0] !== early) bad.push(`what it asked for before the save is ${state("early")[0]}, not ${early}`);
  if (state("late")[0] !== scene.late) bad.push(`what it asked for after the save is ${state("late")[0]}, not ${scene.late}`);
  const count = scene.back ? 1 : scene.machines;
  if (count !== undefined && open.length !== count) bad.push(`${open.length} machines run, not ${count}`);
  if (scene.back && open[0]?.parent !== first) bad.push("the machine does not go on from the first save");
  return bad;
}

/** Runs a scene, with the first call from `place` broken in this `way`. And then what people and the watcher do about it. */
export async function play(name: string, target?: { place: string; way: Way }): Promise<{ called: string[]; broke: boolean; then: string; named: number; bad: string[] }> {
  const scene = SCENES[name]!;
  const world = await begin(scene);
  try {
    const process = new Process(world.client, world.gateway, target, (called, result) => {
      if (called !== "machine.create") return;
      // An image as it comes: with a list of authorities, and names of its own.
      const files = world.cluster.files((result as { id: string }).id);
      for (const path of [BUNDLE, "/etc/hosts"]) files.set(path, { type: "ENTRY_TYPE_FILE", bytes: Buffer.from("as the image has it\n"), mode: 0o644 });
    });
    for (const [called, fails] of Object.entries(scene.too ?? {})) process.trouble.set(called, fails);

    let then = "it waited, and the person stopped it";
    const acting = scene.act(new Controller(process.client, process.gateway, { ...SETTINGS, ...(target ? { patience: 40 } : {}), at: (step) => scene.at?.(step, world) }), world, process)
      .then(() => void (then = "it went on"), (error: Error) => void (then = `it said: ${error.message}`));
    const quiet = async (): Promise<void> => {
      while (!process.broke || performance.now() - process.last < QUIET_MS) await sleep(20);
    };
    const { timeout } = AbortSignal;
    if (target) AbortSignal.timeout = (ms) => timeout.call(AbortSignal, Math.min(ms, LONGEST_MS));
    try {
      await (target ? Promise.race([acting, process.killed, quiet()]) : acting);
    } finally {
      AbortSignal.timeout = timeout;
    }
    if (process.isKilled) then = "it was killed";
    const how = then;
    process.kill();

    // From here on all goes well.
    const calm = new Controller(world.client, world.gateway, SETTINGS);
    if (scene.again && (how !== "it went on" || scene.too)) {
      // Refused, when it was done and only we had not heard so. What is there then is checked below.
      await scene.act(calm, world, process).catch((error: Error) => assert.match(error.message, /^the gateway refused|already/));
    }
    await scene.others?.(calm, world, process);
    await looks(world.client, world.gateway, 4);
    const bad: string[] = [];
    if (scene.gone || (scene.back && name !== "clean")) {
      // An undo is only over when the old machine is gone. Nobody should have to clean up after it.
      const over = new Set((await world.gateway.ledger()).segments.filter(({ state }) => state !== "open").map(({ machine }) => machine));
      for (const { machine, state } of (await world.gateway.ledger()).segments) if (state === "open") over.delete(machine);
      for (const { id } of await world.client.machine.list()) if (over.has(id)) bad.push(`${id} was put back, and is still there before the clean`);
    }
    await calm.clean();
    const { machines, disks } = await calm.leftBehind();
    const named = [...machines, ...disks];
    // Whoever says an undo again, or finishes it, finds the machine that was made for it. Only a start and a fork are begun anew.
    if (!/^(start|fork)/.test(name)) for (const id of machines) bad.push(`${id} was made for an undo and forgotten`);
    bad.push(...(await wrongIn(world, scene, named)));
    // And it can go on: what runs now can be saved.
    for (const { machine, state } of (await world.gateway.ledger()).segments) if (state === "open") await calm.checkpoint(machine);
    return { called: process.called, broke: process.broke, then: how, named: named.length, bad };
  } finally {
    await world.close();
  }
}

/** One test for each of these scenes: every call that it makes, broken in every way. */
export function breakAll(names: readonly string[]): void {
  for (const name of names) test(`${name}: whatever becomes of any call to virtax, nothing is lost, sent unasked or left over in silence`, { timeout: 120_000 }, async (t: TestContext) => {
    t.mock.method(console, "error", () => undefined);
    const { setInterval: every } = globalThis;
    // A process that was killed here only stops: its timers would keep the test from ending.
    t.mock.method(globalThis, "setInterval", ((...given: Parameters<typeof every>) => every(...given).unref()) as never);
    const calm = await play(name);
    assert.deepEqual(calm.bad, [], "without any trouble");
    if (!SCENES[name]!.too) assert.equal(calm.named, 0, "and then nothing is called left over");

    const places = [...new Set(calm.called)], ways = Object.keys(WAYS) as Way[];
    const wrong: string[] = [], lines: object[] = [];
    for (const place of places) for (const way of ways) {
      const { broke, then, named, bad } = await play(name, { place, way });
      if (!broke) wrong.push(`${place} was not called when it was to be broken: ${way}`);
      for (const each of bad) wrong.push(`${place}, ${way}: ${each}`);
      lines.push({ scene: name, place, way, then: then.replace(/\b(mch|cp|dsk|net|pnt)_\w+/g, "$1_…"), named, pass: broke && !bad.length });
    }
    if (process.env["EVERY_CALL"]) appendFileSync(process.env["EVERY_CALL"], lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
    t.diagnostic(`${places.length} places, ${lines.length} breaks`);
    assert.deepEqual(wrong, []);
  });
}
