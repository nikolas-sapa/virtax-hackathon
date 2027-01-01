// An independent reader of an evidence folder. It shares no code with what wrote the folder — no import
// from src/ or test/ — so a mistake in the writer cannot be copied here.
//
// What it can prove: the files agree with each other. What it cannot prove: that the runs happened.
// A folder forged whole, raw lines and all, passes. Its worth is that no single number can be quietly
// changed without the folder falling apart here.
//
// Usage: node killtests/verify-evidence.ts <run folder> [more folders...]
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";

/** Where the raw lines of each committed result sit, and the fields of a raw line that total into it. */
const SOURCES: Record<string, { raw: string; sums: readonly (readonly [raw: string, out: string])[] }> = {
  "00-histories.json": {
    raw: "raw",
    sums: [
      ["histories", "histories"],
      ["crashes", "crashes"],
      ["delivered", "effects_delivered"],
      ["said_no", "said_no_by_a_person"],
      ["remembered", "guesses_remembered"],
    ],
  },
  "group-histories.json": {
    raw: "raw/group",
    sums: [
      ["histories", "histories"],
      ["machines_back", "machines_put_back"],
      ["crashes", "crashes"],
    ],
  },
};

let failures = 0;
const blame = (where: string, problem: string): void => {
  failures++;
  say(`${where}: ${problem}`);
};
const say = (line: string): void => console.log(line);

function checkResult(folder: string, name: string): void {
  let result: Record<string, unknown>;
  try {
    result = JSON.parse(readFileSync(join(folder, name), "utf8")) as Record<string, unknown>;
  } catch (error) {
    blame(name, `does not parse: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  // A result that says how it went must have said that it passed.
  if (result.pass === false) blame(name, `says pass ${JSON.stringify(result.pass)}`);
  for (const check of (result.checks ?? []) as { name: string; pass: boolean }[])
    if (check.pass !== true) blame(name, `its own check "${check.name}" did not pass`);
  // The totals: under `numbers` where the harness keeps them, at the top where it does not.
  const totals = (result.numbers ?? result) as Record<string, number>;

  const source = SOURCES[name];
  if (source === undefined) {
    say(`${name}: stands alone, nothing raw to cross-check it against`);
    return;
  }
  const rawFolder = join(folder, source.raw);
  const lines = existsSync(rawFolder)
    ? readdirSync(rawFolder).filter((each) => each.startsWith("seed-") && each.endsWith(".json")).sort()
    : [];
  if (lines.length === 0) {
    // An older folder, before the harness kept raw lines: the totals stand on nothing but themselves.
    say(`${name}: no raw lines behind it, its totals stand alone`);
    return;
  }
  // Every seed the raw lines hold must be named in the manifest, and every seed the manifest names must
  // have its raw line: the folder tells one story or it is broken.
  const seeds = new Set(lines.map((file) => Number(file.replace("seed-", "").replace(".json", ""))));
  for (const seed of [...readFileSync(join(folder, "manifest.md"), "utf8").matchAll(/SEED=(\d+)/g)].map((found) => Number(found[1])))
    if (!seeds.has(seed)) blame(name, `the manifest asks for seed ${seed}, and there is no raw line for it`);
  // The totals must be the sums of the raw lines, field by field.
  const numbers = new Map<string, number>();
  for (const file of lines) {
    const line = JSON.parse(readFileSync(join(rawFolder, file), "utf8")) as Record<string, number>;
    for (const [rawField] of source.sums) numbers.set(rawField, (numbers.get(rawField) ?? 0) + (line[rawField] ?? 0));
  }
  for (const [rawField, outField] of source.sums) {
    const summed = numbers.get(rawField) ?? 0;
    const said = totals[outField];
    if (typeof said !== "number") blame(name, `says nothing about ${outField}, and the raw lines add up to ${summed}`);
    else if (said !== summed) blame(name, `${outField}: says ${said}, and the raw lines add up to ${summed}`);
    else say(`${name}: ${outField} ${said}, the sum of ${lines.length} raw lines`);
  }
}

// The manifest.json of a folder (#130): what ran, where, with what, and the digest of every file beside
// itself. A receipt that travels with the evidence, so that no file can be changed — here or anywhere —
// without the folder saying so. It cannot prove the run happened either; it proves the folder is the
// folder that was committed, and says in one place what made it.
function checkManifest(folder: string): void {
  const before = failures;
  const file = join(folder, "manifest.json");
  if (!existsSync(file)) {
    blame("manifest.json", "there is none: what made this folder, and the digest of every file in it, are written nowhere");
    return;
  }
  let manifest: { committed_in?: unknown; digests?: unknown };
  try {
    manifest = JSON.parse(readFileSync(file, "utf8")) as typeof manifest;
  } catch (error) {
    blame("manifest.json", `does not parse: ${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  if (typeof manifest.committed_in !== "string" || !/^[0-9a-f]{40}$/.test(manifest.committed_in))
    blame("manifest.json", "does not name, as a commit's own 40 characters, the commit that keeps it");
  const digests = (manifest.digests ?? {}) as Record<string, string>;
  const files: string[] = [];
  const walk = (at: string): void => {
    for (const each of readdirSync(at).map((name) => join(at, name))) {
      if (statSync(each).isDirectory()) walk(each);
      else files.push(relative(folder, each));
    }
  };
  walk(folder);
  const seen = new Set<string>();
  for (const rel of files.sort()) {
    if (rel === "manifest.json") continue; // it carries the digests; it cannot carry its own
    seen.add(rel);
    const said = digests[rel];
    if (said === undefined) {
      blame("manifest.json", `says nothing of ${rel}`);
      continue;
    }
    const actual = createHash("sha256").update(readFileSync(join(folder, rel))).digest("hex");
    if (actual !== said) blame("manifest.json", `${rel}: its digest is ${actual}, not the ${said} written down`);
  }
  for (const rel of Object.keys(digests).sort())
    if (!seen.has(rel)) blame("manifest.json", `names ${rel}, and there is no such file`);
  if (failures === before) say(`manifest.json: ${Object.keys(digests).length} files, every digest agrees`);
}

function checkFolder(folder: string): void {
  if (!existsSync(folder)) {
    blame(folder, "there is no such folder");
    return;
  }
  say(folder);
  // The date in the name must hold for everything in the folder.
  const day = basename(folder);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) blame(folder, "is not named for a date");
  for (const name of readdirSync(folder).filter((each) => each.endsWith(".json") && each !== "manifest.json")) {
    const at = (JSON.parse(readFileSync(join(folder, name), "utf8")) as { at?: string }).at;
    if (at !== undefined && !at.startsWith(day)) blame(name, `is dated ${at}, outside ${day}`);
  }
  // Every tap file must say it passed, whatever it is a tap of.
  for (const name of readdirSync(folder).filter((each) => each.startsWith("tap-"))) {
    const text = readFileSync(join(folder, name), "utf8");
    if (!text.includes("# fail 0")) blame(name, "does not say # fail 0");
    if (/^not ok /m.test(text)) blame(name, "has a test that failed");
  }
  for (const name of readdirSync(folder).filter((each) => each.endsWith(".json") && each !== "manifest.json")) checkResult(folder, name);
  checkManifest(folder);
}

let ran = false;
for (const folder of process.argv.slice(2)) {
  ran = true;
  checkFolder(folder);
}
if (!ran) {
  say("usage: node killtests/verify-evidence.ts <run folder> [more folders...]");
  process.exitCode = 1;
} else if (failures === 0) say("all agreed");
else {
  say(`${failures} disagreement(s)`);
  process.exitCode = 1;
}
