// The evidence folders under docs/bench/runs are committed numbers. This is the negative control of
// those numbers: an independent reader, built from the spec alone, that shares no code with what wrote
// the folders. It proves the arithmetic and the cross-references agree. What it cannot prove is that
// the runs happened — for that there is the raw line for every seed, and the tap file over it.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { test } from "node:test";

const RUNS = ["2026-12-23", "2027-01-01"];

for (const run of RUNS) {
  test(`the evidence of ${run} verifies`, () => {
    const out = execFileSync(process.execPath, ["killtests/verify-evidence.ts", join("docs", "bench", "runs", run)], {
      encoding: "utf8",
    });
    assert.match(out, /all agreed/);
  });
}

test("the verifier notices a changed number", () => {
  const forged = mkdtempSync(join(tmpdir(), "evidence-"));
  cpSync(join("docs", "bench", "runs", "2027-01-01"), join(forged, "run"), { recursive: true });
  const file = join(forged, "run", "00-histories.json");
  const result = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  const numbers = result.numbers as Record<string, number>;
  numbers["crashes"] = (numbers["crashes"] ?? 0) + 1; // one crash, quietly moved
  writeFileSync(file, JSON.stringify(result, null, 2));
  const out = spawnSync(process.execPath, ["killtests/verify-evidence.ts", join(forged, "run")], { encoding: "utf8" });
  assert.notEqual(out.status, 0, "a folder whose totals were moved must not pass");
  assert.match(out.stdout ?? "", /disagreement/);
});

test("the verifier notices a changed file that no sum covers", () => {
  // A tap file is checked by no arithmetic: a line added to it changes no total. The manifest's
  // digests are what hold it in place.
  const forged = mkdtempSync(join(tmpdir(), "evidence-"));
  cpSync(join("docs", "bench", "runs", "2027-01-01"), join(forged, "run"), { recursive: true });
  const file = join(forged, "run", "tap-1000000.txt");
  appendFileSync(file, "# a line that was never said\n");
  const out = spawnSync(process.execPath, ["killtests/verify-evidence.ts", join(forged, "run")], { encoding: "utf8" });
  assert.notEqual(out.status, 0, "a folder whose tap file was touched must not pass");
  assert.match(out.stdout ?? "", /tap-1000000\.txt/);
});

test("the verifier notices a file the manifest says nothing of", () => {
  const forged = mkdtempSync(join(tmpdir(), "evidence-"));
  cpSync(join("docs", "bench", "runs", "2027-01-01"), join(forged, "run"), { recursive: true });
  writeFileSync(join(forged, "run", "07-something-else.json"), '{"pass": true}\n');
  const out = spawnSync(process.execPath, ["killtests/verify-evidence.ts", join(forged, "run")], { encoding: "utf8" });
  assert.notEqual(out.status, 0, "a folder with a file its manifest does not name must not pass");
  assert.match(out.stdout ?? "", /07-something-else\.json/);
});
