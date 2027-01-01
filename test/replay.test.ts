// The replay oracle ([#127](https://github.com/nikolas-sapa/virtax-hackathon/issues/127)): judge a twin forked from
// just before a suspected request against the run that was recorded.
//
// A recorded run is in the journal: machine `a` asked for a payment, and the payment is held. From the checkpoint
// just before that request, a twin is forked — another machine on a branch of its own, which the journal alone
// describes. Then the suspected request is replayed in the twin, and the judgement is read out of the journal, not
// out of anything the test kept on the side:
//
//   1. the twin that never hears the request ends clean — nothing of it stands on the twin's line;
//   2. the twin that replays it carries the very effect the ledger recorded, and a person's no sends it back,
//      to the checkpoint it was forked from, leaving nothing behind;
//   3. the source, told the same no, ends the same way — the twin predicts the source.
//
// The twin here is a branch of the ledger (`undo fork` on a real virtax, without virtax): what a fork of a RUNNING
// machine inherits is kill-test 18's question, and is not asked again here. What this oracle can and cannot prove
// is in docs/22-replay-oracle.md.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, request } from "node:http";
import { type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Effect } from "../src/ledger.ts";
import { operator } from "../src/operator.ts";

type Journal = Awaited<ReturnType<ReturnType<typeof operator>["ledger"]>>;

/** The outside world: what arrives, by Idempotency-Key. Nothing arrives until a person commits. */
async function setUp(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "undo-replay-"));
  const arrived = new Map<string, string[]>();
  const receiver = createServer(async (asked, response) => {
    let body = "";
    for await (const chunk of asked) body += String(chunk);
    const key = String(asked.headers["idempotency-key"]);
    arrived.set(key, [...(arrived.get(key) ?? []), body]);
    response.writeHead(200).end("ok");
  });
  await new Promise<void>((done) => receiver.listen(0, "127.0.0.1", done));
  t.after(() => receiver.close());
  const routes = JSON.stringify({ pay: { url: `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/` } });
  const child = spawn(process.execPath, [join(import.meta.dirname, "gateway-process.ts"), home, routes], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => {
    child.kill("SIGKILL");
    rmSync(home, { recursive: true });
  });
  const port = await new Promise<number>((done, failed) => {
    child.stdout!.once("data", (line) => done(Number(line)));
    child.once("exit", () => failed(new Error("the gateway ended before it listened")));
  });
  const operate = operator(join(home, "operator.sock"));

  /** Asks as a guest does. The test's gateway takes the machine from a header. */
  const ask = (machine: string, key: string, body: unknown): Promise<{ status: number; body: Record<string, string> }> =>
    new Promise((done, failed) => {
      const sent = request({ port, host: "127.0.0.1", path: "/effects/pay", method: "POST", headers: { "idempotency-key": key, "x-test-machine": machine } }, async (response) => {
        let text = "";
        for await (const chunk of response) text += String(chunk);
        done({ status: response.statusCode!, body: JSON.parse(text) as Record<string, string> });
      });
      sent.once("error", failed).end(JSON.stringify(body));
    });
  return { operate, arrived, ask };
}

/** A checkpoint just before the suspected request, and the request itself, asked by `a` and held. */
async function recorded(t: TestContext): Promise<{ operate: ReturnType<typeof operator>; arrived: Map<string, string[]>; ask: Awaited<ReturnType<typeof setUp>>["ask"]; checkpoint: string; held: string }> {
  const { operate, arrived, ask } = await setUp(t);
  await operate.run({ do: "begin", machine: "a" });
  const { event } = await operate.run({ do: "close-gate", machine: "a" });
  await operate.run({ do: "seal", machine: "a", ticket: (event as { ticket: string }).ticket, point: "before" });
  const checkpoint = (await operate.ledger()).segments.find(({ state }) => state === "sealed")!.id;
  await ask("a", "k1", { euros: 5 });
  const held = (await operate.ledger()).effects.find(({ key }) => key === "k1")!.id;
  return { operate, arrived, ask, checkpoint, held };
}

/** The journal's line for one effect: what was asked, and what became of it. */
const storyOf = (effects: Journal["effects"], id: string) => {
  const effect: Effect | undefined = effects.find(({ id: own }) => own === id);
  assert.ok(effect, `the journal has no effect ${id}`);
  return { key: effect.key, route: effect.route, body: effect.body, state: effect.state };
};

test("the twin that never hears the request ends clean", async (t) => {
  const { operate, arrived, checkpoint, held } = await recorded(t);

  // The twin is forked from the checkpoint the request stands after: it was not there when the request was made.
  await operate.run({ do: "bind", checkpoint, machine: "clean" });
  const journal = await operate.ledger();
  const clean = journal.segments.find(({ machine }) => machine === "clean")!;
  assert.equal(clean.parent, checkpoint);
  assert.equal(clean.state, "open");

  // A person says no to the request of the source. The twin never hears of any of it.
  await operate.run({ do: "undo", machine: "a", checkpoint });

  const after = await operate.ledger();
  assert.deepEqual(after.segments.find(({ id }) => id === clean.id), clean, "the twin's history did not move");
  assert.equal(after.effects.filter((effect) => effect.segment === clean.id).length, 0, "nothing stands on the twin's line");
  assert.equal(storyOf(after.effects, held).state, "discarded", "the request itself was given up");
  assert.equal(arrived.size, 0, "and nothing left for the world");
});

test("the twin that replays it carries its effect, and a person's no sends it back", async (t) => {
  const { operate, arrived, ask, checkpoint, held } = await recorded(t);
  const before = await operate.ledger();

  await operate.run({ do: "bind", checkpoint, machine: "twin" });
  const asked = await ask("twin", "k1", { euros: 5 });
  assert.equal(asked.status, 202, "the replay is held, as the recorded one was");

  const journal = await operate.ledger();
  const twin = journal.segments.find(({ machine }) => machine === "twin")!;
  const replayed = journal.effects.find((effect) => effect.segment === twin.id)!.id;
  assert.deepEqual(
    storyOf(journal.effects, replayed),
    storyOf(before.effects, held),
    "the twin carries the very effect the ledger recorded for the source",
  );

  // The person says no: the twin goes back to the checkpoint it was forked from, and the replay is given up.
  await operate.run({ do: "undo", machine: "twin", checkpoint });
  const after = await operate.ledger();
  assert.equal(after.segments.find(({ id }) => id === twin.id)!.state, "void");
  assert.equal(storyOf(after.effects, replayed).state, "discarded");
  assert.deepEqual((await operate.undone("twin", checkpoint)).left, [], "nothing of the replay had left");
  assert.equal(arrived.size, 0, "and nothing reached the world");
});

test("the source behaves identically to the replaying twin", async (t) => {
  const { operate, ask, checkpoint, held } = await recorded(t);
  await operate.run({ do: "bind", checkpoint, machine: "twin" });
  await ask("twin", "k1", { euros: 5 });

  // The same no, said to each in turn.
  await operate.run({ do: "undo", machine: "twin", checkpoint });
  await operate.run({ do: "undo", machine: "a", checkpoint });

  const journal = await operate.ledger();
  const replayed = journal.effects.find((effect) => effect.machine === "twin")!.id;
  const askedSegment = journal.effects.find(({ id }) => id === held)!.segment;
  assert.deepEqual(storyOf(journal.effects, replayed), storyOf(journal.effects, held), "the same request, the same end");
  assert.equal(
    journal.segments.find(({ id }) => id === replayedSegment(journal, replayed))!.state,
    journal.segments.find(({ id }) => id === askedSegment)!.state,
    "both histories went back the same way",
  );
  assert.deepEqual((await operate.undone("twin", checkpoint)).left, [], "the twin left nothing behind");
  assert.deepEqual((await operate.undone("a", checkpoint)).left, [], "nor did the source");
  // The past they share — the checkpoint they were both forked from — is untouched in both.
  const shared = journal.segments.find(({ id }) => id === checkpoint)!;
  assert.equal(shared.state, "sealed");
  assert.equal(journal.effects.filter((effect) => effect.segment === shared.id).length, 0);
});

/** The segment an effect was asked in, out of the journal. */
const replayedSegment = (journal: Journal, id: string): string => journal.effects.find(({ id: own }) => own === id)!.segment;
