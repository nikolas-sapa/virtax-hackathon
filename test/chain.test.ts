// The chain itself: the same journal, attacked the way a saboteur would attack it, and read back the way the
// store reads it back. The tampers here are the chain's own: a row rewritten in the middle, a row appended
// without the digest that would make it ours, and a restart in the middle of a chain that must go on.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { Store } from "../src/store.ts";

/** A journal with one machine's begin and two asks in it, closed cleanly, left for the tampering. */
function built(): string {
  const home = mkdtempSync(join(tmpdir(), "chain-"));
  const store = new Store(join(home, "ledger.db"));
  store.run({ do: "begin", machine: "m1" });
  store.run({ do: "ask", machine: "m1", key: "k1", route: "pay", body: "pay 101" });
  store.run({ do: "ask", machine: "m1", key: "k2", route: "pay", body: "pay 102" });
  store.close();
  return home;
}

test("a row rewritten in the middle is refused, and the entry is named", () => {
  const home = built();
  const db = new DatabaseSync(join(home, "ledger.db"));
  db.prepare("UPDATE events SET event = ? WHERE seq = 2").run('{"is":"forged"}');
  db.close();
  assert.throws(() => new Store(join(home, "ledger.db")), /broken: entry 2/);
});

test("a row rewritten in the middle keeps the rows after it from passing too", () => {
  const home = built();
  const db = new DatabaseSync(join(home, "ledger.db"));
  db.prepare("UPDATE events SET event = ? WHERE seq = 1").run('{"is":"forged"}');
  db.close();
  assert.throws(() => new Store(join(home, "ledger.db")), /broken: entry 1/);
});

test("a row appended without the digest that would make it ours is refused", () => {
  const home = built();
  const db = new DatabaseSync(join(home, "ledger.db"));
  db.prepare("INSERT INTO events (seq, event, digest) VALUES (4, ?, ?)").run('{"is":"forged"}', "a".repeat(64));
  db.close();
  assert.throws(() => new Store(join(home, "ledger.db")), /broken: entry 4/);
});

test("the chain continues after a restart, and the journal reads back whole", () => {
  const home = built();
  const store = new Store(join(home, "ledger.db"));
  assert.equal(store.chain, "chained");
  assert.equal(store.ledger.count, 3);
  store.run({ do: "ask", machine: "m1", key: "k3", route: "pay", body: "pay 103" });
  store.close();
  const again = new Store(join(home, "ledger.db"));
  assert.equal(again.chain, "chained");
  assert.equal(again.ledger.count, 4);
  again.close();
});

test("a journal written before the chain verifies as unchained, with a warning, and gains its chain", () => {
  const home = mkdtempSync(join(tmpdir(), "chain-"));
  const db = new DatabaseSync(join(home, "ledger.db"));
  db.exec("CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, event TEXT NOT NULL) STRICT");
  db.prepare("INSERT INTO events (seq, event) VALUES (1, ?)").run(JSON.stringify({ is: "begun", segment: "cp_old", machine: "m1" }));
  db.close();
  const store = new Store(join(home, "ledger.db"));
  assert.equal(store.chain, "unchained (old format)");
  store.run({ do: "ask", machine: "m1", key: "k1", route: "pay", body: "pay 101" });
  store.close();
  const again = new Store(join(home, "ledger.db"));
  assert.equal(again.chain, "chained");
  assert.equal(again.ledger.count, 2);
  again.close();
  rmSync(home, { recursive: true, force: true });
});
