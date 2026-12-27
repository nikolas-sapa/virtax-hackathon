// A server that has been used for days keeps every earlier run in its ledger, and the machines of those runs may still be open.
// The watcher asks 20 times a second who must be saved. If that takes longer for each old machine, everything else waits for it:
// so it went on our own server, where going back took 13 s instead of one (#118). What is counted here is how often a rule goes
// through the whole history, and not the time, which differs from one computer to the next.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { operatorsDoor } from "../src/gateway.ts";
import { type Command, type Event, type Ledger, decide, empty, evolve, groupNow, manifestOf, toRewind, toSave } from "../src/ledger.ts";
import { operator } from "../src/operator.ts";
import { Sender } from "../src/sender.ts";
import { Store } from "../src/store.ts";
import { spread } from "./a-spread.ts";

/** Adds what a demo with four machines leaves behind, played until `until` or to its end, under names of its own. */
function played(into: Ledger, run: number, until?: string): void {
  const home = mkdtempSync(join(tmpdir(), "undo-"));
  const { play, ledger } = spread((run % 3) + 1, home);
  for (const step of play()) if (step === until) break;
  rmSync(home, { recursive: true });
  const own = <Value>(value: Value): Value =>
    JSON.parse(JSON.stringify(value)
      .replace(/"(cp|eff|msg|rep)_(\d+)"/g, (_, kind: string, at: string) => `"${kind}_${Number(at) + run * 1_000}"`)
      .replace(/"(machine|insteadOf)":"([^"]+)"/g, (_, field: string, name: string) => `"${field}":"${name}-${run}"`)
      .replace(/"name":"(\w+)\.internal"/g, (_, name: string) => `"name":"${name}-${run}.internal"`)) as Value;
  for (const each of own([...ledger.segments.values()])) {
    into.segments.set(each.id, each);
    if (each.state === "open") into.open.set(each.machine, each.id);
  }
  for (const each of own([...ledger.effects.values()])) into.effects.set(each.id, each);
  for (const each of own([...ledger.messages.values()])) into.messages.set(each.id, each);
  for (const each of own([...ledger.replies.values()])) into.replies.set(each.id, each);
  into.count += ledger.count;
}
/** How often `rule` goes through all effects or all segments. */
function looks(ledger: Ledger, rule: () => unknown): number {
  let times = 0;
  for (const all of [ledger.effects, ledger.segments]) {
    const values = all.values.bind(all);
    Object.assign(all, { values: () => (times++, values()) });
  }
  rule();
  for (const all of [ledger.effects, ledger.segments]) delete (all as { values?: unknown }).values;
  return times;
}
/** `old` demos that are over, or were cut off at `until`, and one in which a machine waits to be saved now. */
const used = (old: number, into = empty(), until?: string): Ledger => {
  for (let run = 1; run <= old; run++) played(into, run, until);
  played(into, old + 1, "shop waits for 1");
  return into;
};

/** `old` machines in no group that each went back after a wrong guess, long ago, and one that has yet to. */
function alone(old: number): Ledger {
  const ledger = empty();
  const run = (command: Command): Event => {
    const event = decide(ledger, command)!;
    evolve(ledger, event);
    return event;
  };
  for (let at = 0; at <= old; at++) {
    const machine = `alone-${at}`;
    const { segment } = run({ do: "begin", machine }) as Event & { is: "begun" };
    const { effect } = run({ do: "ask", machine, route: "bank", body: "{}", guess: "{}" }) as Event & { is: "asked" };
    const { ticket } = run({ do: "close-gate", machine }) as Event & { is: "gate-closed" };
    run({ do: "seal", machine, ticket, point: `point-${at}` });
    run({ do: "commit", checkpoint: segment, manifest: manifestOf(ledger, segment) });
    run({ do: "send", effect });
    run({ do: "settle", effect, as: "rejected", answer: "402 {}" });
    if (at === old) break;
    run({ do: "undo", machine, checkpoint: segment });
    run({ do: "bind", checkpoint: segment, machine: `${machine}-again`, insteadOf: machine });
    run({ do: "restored", machine: `${machine}-again` });
    run({ do: "told", effect, to: `${machine}-again` });
  }
  return ledger;
}
test("who must go back: old wrong guesses do not make the gateway go through the whole history again for each of them", () => {
  const [few, many] = [alone(3), alone(30)];
  assert.deepEqual(toRewind(many).map(({ machines }) => machines), [["alone-30"]]);
  assert.ok(looks(many, () => toRewind(many)) <= looks(few, () => toRewind(few)), `${looks(few, () => toRewind(few))} times with 3 old guesses, ${looks(many, () => toRewind(many))} with 30`);
});

for (const [name, rule] of Object.entries({ "who must be saved": toSave, "who must go back": toRewind, "where each machine stands": groupNow }))
  // Over, cut off while one machine speaks to another, and cut off before those that heard of a wrong guess went back.
  for (const until of [undefined, "shop speaks to warehouse", "warehouse speaks to buyer", "the bank said no"]) test(`${name}: old machines do not make the gateway go through the whole history again for each of them, ${until ? `cut off when ${until}` : "when their demo is over"}`, () => {
    const [few, many] = [used(3, empty(), until), used(30, empty(), until)];
    assert.ok(looks(many, () => rule(many)) <= looks(few, () => rule(few)), `${looks(few, () => rule(few))} times with 3 old demos, ${looks(many, () => rule(many))} with 30`);
  });

test("what old machines left behind changes nothing in who must be saved", () => assert.deepEqual(toSave(used(5)), ["shop-6"]));

test("while nothing happens, the watcher's question costs nothing", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "undo-")), socket = join(home, "s");
  const store = new Store(join(home, "ledger.db"));
  used(5, store.ledger);
  const server = createServer(operatorsDoor(store, new Sender(store, {})));
  await new Promise<void>((done) => server.listen(socket, done));
  t.after(() => { server.close(); store.close(); rmSync(home, { recursive: true }); });
  const gateway = operator(socket);
  const first = await gateway.guesses();
  assert.deepEqual(first.save, ["shop-6"]);
  let times = 0;
  const values = store.ledger.effects.values.bind(store.ledger.effects);
  Object.assign(store.ledger.effects, { values: () => (times++, values()) });
  assert.deepEqual(await gateway.guesses(), first);
  assert.equal(times, 0);
  // It is told of what happens next, at once.
  const { event } = await gateway.run({ do: "close-gate", machine: "shop-6" });
  assert.deepEqual((await gateway.guesses()).gated, [{ machine: "shop-6", ticket: (event as { ticket: string }).ticket }]);
});
