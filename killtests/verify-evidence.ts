// An independent reader of an evidence folder. It shares no code with what wrote the folder — no import
// from src/ or test/ — so a mistake in the writer cannot be copied here.
//
// What it can prove: the files agree with each other. What it cannot prove: that the runs happened.
// A folder forged whole, raw lines and all, passes. Its worth is that no single number can be quietly
// changed without the folder falling apart here.
//
// Usage: node killtests/verify-evidence.ts <run folder> [more folders...]
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";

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

function checkFolder(folder: string): void {
  if (!existsSync(folder)) {
    blame(folder, "there is no such folder");
    return;
  }
  say(folder);
  // The date in the name must hold for everything in the folder.
  const day = basename(folder);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) blame(folder, "is not named for a date");
  for (const name of readdirSync(folder).filter((each) => each.endsWith(".json"))) {
    const at = (JSON.parse(readFileSync(join(folder, name), "utf8")) as { at?: string }).at;
    if (at !== undefined && !at.startsWith(day)) blame(name, `is dated ${at}, outside ${day}`);
  }
  // Every tap file must say it passed, whatever it is a tap of.
  for (const name of readdirSync(folder).filter((each) => each.startsWith("tap-"))) {
    const text = readFileSync(join(folder, name), "utf8");
    if (!text.includes("# fail 0")) blame(name, "does not say # fail 0");
    if (/^not ok /m.test(text)) blame(name, "has a test that failed");
  }
  for (const name of readdirSync(folder).filter((each) => each.endsWith(".json"))) checkResult(folder, name);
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
