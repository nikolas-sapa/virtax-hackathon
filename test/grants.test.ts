// The grants algebra: how long a held request may wait for a person (TTL), how often the same request may be
// asked again (max uses), and what a person's no cancels (revocation). Pure ledger: the times are written into
// the commands the way the gateway writes its clock onto the real ones, so nothing here waits for anything.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { GRANT, type Event, type Refused, effectsOn, manifestOf } from "../src/ledger.ts";
import { Store } from "../src/store.ts";

const HOUR = 3_600_000;

/** The effect that an `asked` event made. */
const asked = (event: Event | undefined): string => {
  assert.ok(event?.is === "asked", "the ask made no effect");
  return event.effect;
};

/** An empty ledger on disk, gone when the test is over. */
function opened(t: TestContext): Store {
  const home = mkdtempSync(join(tmpdir(), "grants-"));
  const store = new Store(join(home, "ledger.db"));
  t.after(() => {
    try {
      store.close();
    } catch { /* closed already */ }
    rmSync(home, { recursive: true, force: true });
  });
  return store;
}

/** Seals what the machine has asked for since its last save, so that it has a checkpoint to go back to. */
function seal(store: Store, machine: string): string {
  const gate = store.run({ do: "close-gate", machine });
  assert.ok(gate?.is === "gate-closed");
  const checkpoint = store.ledger.open.get(machine)!;
  store.run({ do: "seal", machine, ticket: gate.ticket, point: `p_${store.ledger.count}` });
  return checkpoint;
}

/** One machine with one held request, sealed at a checkpoint, with the manifest a commit of it would release. */
function held(store: Store, { key = "k1", at = 0, ttl, guess }: { key?: string; at?: number; ttl?: number; guess?: string } = {}): { checkpoint: string; manifest: string; effect: string } {
  store.run({ do: "begin", machine: "m1" });
  const effect = asked(store.run({
    do: "ask", machine: "m1", key, route: "pay", body: "pay 101", at,
    ...(ttl === undefined ? {} : { ttl }), ...(guess === undefined ? {} : { guess }),
  }));
  const checkpoint = seal(store, "m1");
  return { checkpoint, manifest: manifestOf(store.ledger, checkpoint), effect };
}

/** What the gateway refused, when it refused. */
function refused(run: () => unknown): Refused {
  try {
    run();
  } catch (error) {
    return error as Refused;
  }
  throw new Error("the gateway did not refuse");
}

test("a held request past its TTL is refused by its commit, with the way out in one line", (t) => {
  const store = opened(t);
  const { checkpoint, manifest, effect } = held(store, { at: 0, ttl: 6 * HOUR });
  const late = refused(() => store.run({ do: "commit", checkpoint, manifest, at: 7 * HOUR }));
  assert.equal(late.code, "expired");
  // One line, that says what ran out, how late, and both ways out.
  assert.ok(!late.message.includes("\n"), late.message);
  assert.ok(late.message.includes(effect) && late.message.includes("undo refuse") && late.message.includes("--even-expired"), late.message);
  // Nothing was released: the effect is still held, and the person may still say no to it.
  assert.equal(store.ledger.effects.get(effect)!.state, "held");
});

test("a person who has read that sends it anyway: --even-expired commits a grant that ran out", (t) => {
  const store = opened(t);
  const { checkpoint, manifest, effect } = held(store, { at: 0, ttl: 6 * HOUR });
  store.run({ do: "commit", checkpoint, manifest, at: 7 * HOUR, even: true });
  assert.equal(store.ledger.effects.get(effect)!.state, "approved");
});

test("a commit inside the TTL releases as it always did", (t) => {
  const store = opened(t);
  const { checkpoint, manifest, effect } = held(store, { at: 0, ttl: 6 * HOUR });
  store.run({ do: "commit", checkpoint, manifest, at: 5 * HOUR });
  assert.equal(store.ledger.effects.get(effect)!.state, "approved");
});

test("without a ttl on the route, the grant is six hours", (t) => {
  const store = opened(t);
  const { checkpoint, manifest } = held(store, { at: 0 });
  assert.throws(() => store.run({ do: "commit", checkpoint, manifest, at: 6 * HOUR + 1 }), /expired/);
  const fresh = opened(t);
  const other = held(fresh, { key: "k2", at: 0 });
  fresh.run({ do: "commit", checkpoint: other.checkpoint, manifest: other.manifest, at: GRANT.ttl * 1000 - 1 });
  assert.equal(fresh.ledger.effects.get(other.effect)!.state, "approved");
});

test("a grant is spent: the answer of a guessed ask may be given out only so often", (t) => {
  const home = mkdtempSync(join(tmpdir(), "grants-"));
  const store = new Store(join(home, "ledger.db"));
  t.after(() => {
    try {
      store.close();
    } catch { /* closed already */ }
    rmSync(home, { recursive: true, force: true });
  });
  store.run({ do: "begin", machine: "m1" });
  store.run({ do: "ask", machine: "m1", key: "k1", route: "pay", body: "pay 101", at: 0, guess: '{"status":"paid"}', uses: 2 });
  // The same ask again under the same key — an answer that was lost, a machine put back — is the answer given
  // out once more, and written down.
  assert.equal(store.run({ do: "ask", machine: "m1", key: "k1", route: "pay", body: "pay 101", at: 0, uses: 2 })?.is, "asked-again");
  const spent = refused(() => store.run({ do: "ask", machine: "m1", key: "k1", route: "pay", body: "pay 101", at: 0, uses: 2 }));
  assert.equal(spent.code, "too-much");
  assert.ok(!spent.message.includes("\n") && spent.message.includes("k1"), spent.message);
  // The count is on the disk: a gateway that starts again does not spend the grant anew.
  try {
    store.close();
  } catch { /* closed already */ }
  const reopened = new Store(join(home, "ledger.db"));
  assert.equal(refused(() => reopened.run({ do: "ask", machine: "m1", key: "k1", route: "pay", body: "pay 101", at: 0, uses: 2 })).code, "too-much");
  reopened.close();
  // A request without a guess has no answer to give out again: its ask is one effect, however often under the key.
  const plain = new Store(join(home, "plain.db"));
  plain.run({ do: "begin", machine: "m1" });
  plain.run({ do: "ask", machine: "m1", key: "k1", route: "pay", body: "pay 101", at: 0, uses: 1 });
  assert.equal(plain.run({ do: "ask", machine: "m1", key: "k1", route: "pay", body: "pay 101", at: 0, uses: 1 }), undefined);
  plain.close();
  rmSync(join(home, "plain.db"), { force: true });
});

test("a person's always-no means a retry hears refused, not the old guess", (t) => {
  const store = opened(t);
  store.run({ do: "begin", machine: "m1" });
  const first = asked(store.run({ do: "ask", machine: "m1", key: "k1", route: "pay", body: "pay 101", at: 0, guess: '{"status":"paid"}' }));
  store.run({ do: "refuse", effect: first, reason: "no charges tonight", always: true });
  // The relay asks once more with the same key, as it does after the machine went back: no second effect is
  // made, and the one there is answers the retry — with the refusal, and with no guess in it.
  const again = store.run({ do: "ask", machine: "m1", key: "k1", route: "pay", body: "pay 101", at: 0, guess: '{"status":"paid"}' });
  assert.equal(again?.is, "asked-again");
  const heard = effectsOn(store.ledger, store.ledger.open.get("m1")!).find((each) => each.key === "k1")!;
  assert.equal(heard.id, first);
  assert.equal(heard.refused, "no charges tonight");
  assert.match(heard.answer!, /^403 /);
  // A program that gives no key asks as one of its own, and is told the no at once, with no guess.
  const fresh = asked(store.run({ do: "ask", machine: "m1", route: "pay", body: "pay 101", at: 0, guess: '{"status":"paid"}' }));
  const unkeyed = store.ledger.effects.get(fresh)!;
  assert.equal(unkeyed.refused, "no charges tonight");
  assert.equal(unkeyed.guess, undefined);
  assert.match(unkeyed.answer!, /^403 /);
});

test("an always-no cancels the identical held request on every machine, not only the one it was said to", (t) => {
  const store = opened(t);
  store.run({ do: "begin", machine: "m1" });
  store.run({ do: "begin", machine: "m2" });
  const mine = asked(store.run({ do: "ask", machine: "m1", key: "k1", route: "pay", body: "pay 101", at: 0, guess: '{"status":"paid"}' }));
  const other = asked(store.run({ do: "ask", machine: "m2", key: "k1", route: "pay", body: "pay 101", at: 0, guess: '{"status":"paid"}' }));
  const different = asked(store.run({ do: "ask", machine: "m2", key: "k2", route: "pay", body: "pay 202", at: 0, guess: '{"status":"paid"}' }));
  store.run({ do: "refuse", effect: mine, reason: "no charges tonight", always: true });
  const also = store.ledger.effects.get(other)!;
  assert.equal(also.state, "rejected");
  assert.equal(also.refused, "no charges tonight");
  assert.equal(also.verdict, "wrong");
  // A different request is nobody's grant to cancel: it waits as it did.
  assert.equal(store.ledger.effects.get(different)!.state, "held");
});

test("a plain no is one ask's no: it does not reach another machine's identical request", (t) => {
  const store = opened(t);
  store.run({ do: "begin", machine: "m1" });
  store.run({ do: "begin", machine: "m2" });
  const mine = asked(store.run({ do: "ask", machine: "m1", key: "k1", route: "pay", body: "pay 101", at: 0, guess: '{"status":"paid"}' }));
  const other = asked(store.run({ do: "ask", machine: "m2", key: "k1", route: "pay", body: "pay 101", at: 0, guess: '{"status":"paid"}' }));
  store.run({ do: "refuse", effect: mine, reason: "not this one" });
  assert.equal(store.ledger.effects.get(mine)!.state, "rejected");
  assert.equal(store.ledger.effects.get(other)!.state, "held");
});
