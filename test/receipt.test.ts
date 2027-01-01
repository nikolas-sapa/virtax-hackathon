// The receipt: what a stranger can check without the gateway, and what the check catches. The journal here
// is the store's own; the check is the standalone verifier, run as a stranger would run it — as another
// process, sharing no memory with what printed the receipt.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Store } from "../src/store.ts";
import { receiptOf } from "../src/receipt.ts";
import { operator } from "../src/operator.ts";

const verify = (file: string) =>
  spawnSync(process.execPath, [join(import.meta.dirname, "../killtests/verify-receipt.ts"), file], { encoding: "utf8" });

/** A journal with one machine, one guessed request on a saved history, and one asked since the save. */
function built(): Store {
  const store = new Store(join(mkdtempSync(join(tmpdir(), "receipt-")), "ledger.db"));
  store.run({ do: "begin", machine: "m1" });
  store.run({ do: "ask", machine: "m1", key: "k1", route: "pay", body: "pay 101", guess: "ok" });
  const gate = store.run({ do: "close-gate", machine: "m1" });
  if (gate?.is !== "gate-closed") throw new Error("the gate did not close");
  store.run({ do: "seal", machine: "m1", ticket: gate.ticket, point: "p1" });
  store.run({ do: "ask", machine: "m1", key: "k2", route: "pay", body: "pay 102" });
  return store;
}

test("a receipt verifies against the journal that made it", () => {
  const store = built();
  const receipt = receiptOf(store, "eff_2");
  assert.ok(receipt);
  assert.equal(receipt.state, "held");
  assert.equal(receipt.journal, "chained");
  // The digest the receipt carries is the one the chain's own rule makes, made again here from the bytes.
  assert.equal(
    createHash("sha256").update(`${receipt.record.after}\n${receipt.record.seq}\n${receipt.record.event}`, "utf8").digest("hex"),
    receipt.record.digest,
  );
  const file = join(store === undefined ? "" : tmpdir(), `receipt-${Date.now()}.json`);
  writeFileSync(file, JSON.stringify(receipt));
  const said = verify(file);
  assert.equal(said.status, 0, said.stdout + said.stderr);
  assert.match(said.stdout, /valid — eff_2 \(held\), journal row 2/);
  rmSync(file);
  store.close();
});

test("a receipt with one byte changed does not verify", () => {
  const store = built();
  const receipt = receiptOf(store, "eff_2")!;
  const file = join(tmpdir(), `receipt-tampered-${Date.now()}.json`);
  // One byte of the body: pay 101 becomes pay 102.
  const record = { ...receipt.record, event: receipt.record.event.replace("pay 101", "pay 102") };
  writeFileSync(file, JSON.stringify({ ...receipt, record }));
  const said = verify(file);
  assert.equal(said.status, 1, said.stdout);
  assert.match(said.stdout, /INVALID/);
  // And one byte of the digest itself, alone, is caught the same way.
  const digest = receipt.record.digest!;
  writeFileSync(file, JSON.stringify({ ...receipt, record: { ...receipt.record, digest: digest.slice(0, -1) + (digest.endsWith("0") ? "1" : "0") } }));
  assert.match(verify(file).stdout, /INVALID/);
  rmSync(file);
  store.close();
});

test("a receipt for a refused effect says so, and still verifies: the no came after the row", () => {
  const store = built();
  const before = receiptOf(store, "eff_2")!;
  assert.equal(before.state, "held");
  store.run({ do: "refuse", effect: "eff_2", reason: "this account is not ours" });
  const receipt = receiptOf(store, "eff_2")!;
  assert.equal(receipt.state, "refused");
  assert.equal(receipt.refused, "this account is not ours");
  // The record itself is the row that asked for it, which the no did not touch: the same bytes as before.
  assert.equal(receipt.record.event, before.record.event);
  assert.equal(receipt.record.digest, before.record.digest);
  const file = join(tmpdir(), `receipt-refused-${Date.now()}.json`);
  writeFileSync(file, JSON.stringify(receipt));
  const said = verify(file);
  assert.equal(said.status, 0, said.stdout);
  assert.match(said.stdout, /valid — eff_2 \(refused\)/);
  rmSync(file);
  store.close();
});

test("a receipt for a committed effect says so", () => {
  const store = built();
  store.run({ do: "commit", checkpoint: "cp_1", manifest: "eff_2" });
  const receipt = receiptOf(store, "eff_2")!;
  assert.equal(receipt.state, "committed");
  store.close();
});

test("a receipt for an undone effect says so: its history was given up", () => {
  const store = built();
  store.run({ do: "undo", machine: "m1", checkpoint: "cp_1" });
  const receipt = receiptOf(store, "eff_5")!;
  assert.equal(receipt.state, "undone");
  // The one before it is none of these things: the undo did not reach it.
  assert.equal(receiptOf(store, "eff_2")!.state, "held");
  store.close();
});

test("a receipt taken through the gateway, printed by the command line, verified as a stranger would", async () => {
  const { spawn } = await import("node:child_process");
  const home = mkdtempSync(join(tmpdir(), "undo-receipt-"));
  const gateway = spawn(process.execPath, [join(import.meta.dirname, "gateway-process.ts"), home, JSON.stringify({ "api.payments.example": { url: "http://127.0.0.1:1/v1/charges" } }), "", "api.payments.example"], { stdio: ["ignore", "pipe", "inherit"] });
  try {
    const door = await new Promise<string>((done) => gateway.stdout!.once("data", (rows) => done(String(rows).trim())));
    const socket = join(home, "operator.sock");
    await operator(socket).run({ do: "begin", machine: "shop" });
    const asked = spawnSync("curl", ["-s", "--resolve", `api.payments.example:${door}:127.0.0.1`, "-H", "x-test-machine: shop", "-H", "Idempotency-Key: order-7", "--data-binary", '{"order":7}', `http://api.payments.example:${door}/v1/charges`], { encoding: "utf8" });
    assert.equal(asked.status, 0, asked.stderr);
    const { effect_id } = JSON.parse(asked.stdout) as { effect_id: string };
    const undo = spawnSync(process.execPath, [join(import.meta.dirname, "../src/cli.ts"), "receipt", effect_id], { env: { ...process.env, UNDO_SOCKET: socket }, encoding: "utf8" });
    assert.equal(undo.status, 0, undo.stderr);
    const file = join(home, "receipt.json");
    writeFileSync(file, undo.stdout);
    const said = verify(file);
    assert.equal(said.status, 0, said.stdout);
    assert.match(said.stdout, new RegExp(`valid — ${effect_id} \\(held\\)`));
    // One the journal does not hold is said in one line, and nothing is printed.
    const none = spawnSync(process.execPath, [join(import.meta.dirname, "../src/cli.ts"), "receipt", "eff_999"], { env: { ...process.env, UNDO_SOCKET: socket }, encoding: "utf8" });
    assert.equal(none.status, 1);
    assert.match(none.stderr, /there is no effect eff_999/);
    assert.equal(none.stdout, "");
  } finally {
    gateway.kill("SIGKILL");
    rmSync(home, { recursive: true });
  }
});
