// table.ts RUNS: puts the results of every run of bench.sh next to each other, as Markdown.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export interface Result {
  test: string;
  at: string;
  run: string;
  host: { cpu: string; cpus: number; kernel: string; virtualization: string };
  virtax: string;
  pass: boolean;
  numbers: unknown;
}
/** The name of a run, and what each of its tests measured. */
export type Runs = readonly (readonly [string, readonly Result[]])[];

/** Every single number, by its path. Lists are the runs behind a median, and stay in the JSON. */
export function numbersOf(value: unknown, path = ""): [string, number][] {
  if (typeof value === "number") return [[path, value]];
  if (value === null || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.entries(value).flatMap(([name, inner]) => numbersOf(inner, path ? `${path}.${name}` : name));
}

// A cell may be missing (a serverless run records no virtax version); an empty cell, not a crash.
const cell = (text: string | undefined): string => (text ?? "").replaceAll("|", "\\|").replace(/\s+/g, " ");
const row = (cells: readonly string[]): string => `| ${cells.map(cell).join(" | ")} |`;

/** How far the largest is above the smallest. One run has nothing to compare with. */
function spread(values: readonly number[]): string {
  if (values.length < 2) return "";
  const [least, most] = [Math.min(...values), Math.max(...values)];
  if (least === most) return "none";
  return least > 0 ? `${Math.round((most / least - 1) * 100)}%` : `${least} to ${most}`;
}

export function table(runs: Runs): string {
  const names = runs.map(([name]) => name);
  const tests = [...new Set(runs.flatMap(([, results]) => results.map(({ test }) => test)))].sort();
  const out = [
    "# What we measured",
    "",
    "Written by `./bench.sh`. Do not edit it: run that again. Each column is one run, and the JSON behind it is in [runs](runs).",
    "",
    row(["Run", "When it ended (UTC)", "Processor", "CPUs", "Kernel", "Inside", "virtax"]),
    row(Array<string>(7).fill("---")),
  ];
  for (const [name, results] of runs) {
    const last = [...results].sort((a, b) => a.at.localeCompare(b.at)).at(-1);
    if (last) out.push(row([name, last.at, last.host.cpu, String(last.host.cpus), last.host.kernel, last.host.virtualization, last.virtax]));
  }
  for (const test of tests) {
    const columns = runs.map(([, results]) => new Map(numbersOf(results.find((result) => result.test === test)?.numbers)));
    const again = test === "00-histories" ? "part of `./bench.sh`" : test.endsWith("-calm") ? `\`CALM=yes killtests/${test.slice(0, -5)}.sh\`` : `\`killtests/${test}.sh\``;
    out.push("", `## ${test}`, "", `Again: ${again}`, "", row(["Number", ...names, "Difference"]), row(Array<string>(names.length + 2).fill("---")));
    for (const number of new Set(columns.flatMap((column) => [...column.keys()]))) {
      const values = columns.map((column) => column.get(number));
      out.push(row([number, ...values.map((value) => (value === undefined ? "not measured" : String(value))), spread(values.filter((value) => value !== undefined))]));
    }
  }
  return `${out.join("\n")}\n`;
}

if (import.meta.main) {
  const home = process.argv[2]!;
  const runs = readdirSync(home, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name }) => name).sort().map((name) => {
    const files = readdirSync(join(home, name)).filter((file) => file.endsWith(".json")).sort();
    // runs/ also holds evidence of other shapes (raw fuzz counts and the like); the table reads only full results.
    const results = files.map((file) => JSON.parse(readFileSync(join(home, name, file), "utf8")) as Result).filter((result) => typeof result?.at === "string" && result.host !== undefined);
    return [name, results] as const;
  });
  process.stdout.write(table(runs));
}
