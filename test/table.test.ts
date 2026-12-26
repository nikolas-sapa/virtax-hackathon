import assert from "node:assert/strict";
import { test } from "node:test";
import { type Result, numbersOf, table } from "../killtests/table.ts";
import { spreadOf } from "../killtests/ten-times.ts";

const result = (test: string, numbers: unknown, at = "2026-12-27T10:00:00Z"): Result => ({
  test, at, run: "local", host: { cpu: "a | b", cpus: 4, kernel: "7.0", virtualization: "kvm" }, virtax: "0.1.18", pass: true, numbers,
});

test("every single number is found, and lists and texts are left out", () => {
  assert.deepEqual(numbersOf({ ms: { median: 5, runs: [4, 5, 6] }, address: { before: "10.0.0.1" }, kills: 0, none: null }), [["ms.median", 5], ["kills", 0]]);
});

test("two runs stand next to each other, with how far they differ", () => {
  const text = table([
    ["one", [result("01-platform", { fork_ms: 200, payments: 37, kills: 0 })]],
    ["two", [result("01-platform", { fork_ms: 250, payments: 37, kills: 3 })]],
  ]);
  assert.match(text, /^\| fork_ms \| 200 \| 250 \| 25% \|$/m);
  assert.match(text, /^\| payments \| 37 \| 37 \| none \|$/m);
  assert.match(text, /^\| kills \| 0 \| 3 \| 0 to 3 \|$/m);
  assert.match(text, /a \\\| b/, "a processor's name cannot break the table");
});

test("a number that one run lacks is said to be missing, not left out", () => {
  const text = table([["one", [result("01-platform", { a: 1 })]], ["two", [result("01-platform", { a: 1 }), result("06-guess", { b: 2 })]]]);
  assert.match(text, /^\| b \| not measured \| 2 \|  \|$/m);
});

test("ten runs come together with the middle, the least and the most of each number", () => {
  const runs = [30, 10, 20, 40].map((ms) => ({ numbers: { ours: { ms }, kills: 0 } }));
  assert.deepEqual(spreadOf(runs), { "ours.ms": { median: 25, least: 10, most: 40 }, kills: { median: 0, least: 0, most: 0 } });
  assert.deepEqual(spreadOf(runs.slice(0, 3))["ours.ms"], { median: 20, least: 10, most: 30 });
});
