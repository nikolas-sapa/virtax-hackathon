// The controller against virtax's own in-memory control plane and the real gateway doors.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { type MachineId, connect } from "virtax";
import { control } from "virtax/testing";
import { Controller } from "../src/controller.ts";
import { operatorsDoor } from "../src/gateway.ts";
import { manifestOf } from "../src/ledger.ts";
import { operator } from "../src/operator.ts";
import { Sender } from "../src/sender.ts";
import { Store } from "../src/store.ts";

async function setUp(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "undo-"));
  const ran: string[] = [];
  let answered: { output?: string; errors?: string; code?: number } = { output: "0\n" };
  const cluster = await control({ exec: ({ machine, command, user }) => (ran.push(`${machine} ${command.join(" ")} ${user ?? "root"}`), answered) });
  const client = await connect({ endpoint: "api.virtax.example", apiKey: "test" });
  const store = new Store(join(home, "ledger.db"));
  const server = createServer(operatorsDoor(store, new Sender(store, {}), { address: "10.64.255.200", sites: ["a.example", "b.example"], ca: "OUR CA\n", cut: Buffer.from("the program").toString("base64") }));
  await new Promise<void>((done) => server.listen(join(home, "operator.sock"), done));
  t.after(async () => {
    server.close();
    await client.close();
    await cluster.close();
    store.close();
    rmSync(home, { recursive: true });
  });
  const controller = new Controller(client, operator(join(home, "operator.sock")));
  const agent = await controller.start({ name: "agent", image: "docker.io/library/busybox:1.37" });
  return { client, controller, store, agent, ran, answer: (next: typeof answered) => void (answered = next), files: (machine: string) => cluster.files(machine) };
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
  assert.deepEqual(ran, [copy, machine].map(({ id }) => `${id} /etc/undo/cut root`));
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
  assert.deepEqual(new Set(await controller.clean()), new Set<string>([agent.id, one.id]));
  assert.deepEqual((await client.machine.list()).map((each) => each.id), [two.id]);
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

test("hold puts the agent to sleep with its effects held, and a commit wakes the same machine", async (t) => {
  const { client, controller, store, agent, ran } = await setUp(t);
  store.run({ do: "ask", machine: agent.id, key: "k", route: "pay", body: "{}" });
  const { checkpoint, checkpoint_ms, sleep_ms } = await controller.hold(agent.id, "waiting");
  assert.ok(checkpoint_ms >= 0 && sleep_ms >= 0);
  assert.equal((await client.machine.get(agent.id)).phase, "hibernated");
  assert.equal([...store.ledger.effects.values()][0]!.state, "held", "the sleep leaves the gateway's held effects alone");

  // The person decides while the machine sleeps: the commit is the gateway's alone, and wakes the machine.
  store.run({ do: "commit", checkpoint, manifest: manifestOf(store.ledger, checkpoint) });
  const woke = await controller.wake(checkpoint);
  assert.ok(woke !== undefined && woke >= 0);
  const awake = await client.machine.get(agent.id);
  assert.equal(awake.id, agent.id, "the same machine carries on, not a copy made of it");
  assert.equal(awake.phase, "running");
  assert.ok(ran.includes(`${agent.id} /etc/undo/cut root`), "its dead connections are cut, as a copy's are");
  assert.equal([...store.ledger.effects.values()][0]!.state, "approved", "and what the person committed is on its way");
});

test("a commit of another branch leaves a sleeping machine asleep, and one that runs is not woken", async (t) => {
  const { client, controller, store, agent } = await setUp(t);
  const { checkpoint } = await controller.hold(agent.id, "waiting");
  const other = await controller.fork(checkpoint);
  const won = (await controller.checkpoint(other.id)).checkpoint;
  store.run({ do: "commit", checkpoint: won, manifest: manifestOf(store.ledger, won) });
  assert.equal(await controller.wake(checkpoint), undefined, "its history was given up: waking it would run a dead history");
  assert.equal((await client.machine.get(agent.id)).phase, "hibernated");
  assert.equal(await controller.wake(won), undefined, "and a machine that was not asleep is not woken");
});
