// ten-times.ts TEST FOLDER OF: puts the results of one kill-test, each from a server of its own, into one file for docs/bench.
// It fails unless there are OF of them and all passed.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { type Result, numbersOf } from "./table.ts";

/** The middle, the least and the most of every single number. */
export function spreadOf(runs: readonly { readonly numbers: unknown }[]): Record<string, { median: number; least: number; most: number }> {
  const all = new Map<string, number[]>();
  for (const { numbers } of runs) for (const [name, value] of numbersOf(numbers)) all.set(name, [...(all.get(name) ?? []), value]);
  return Object.fromEntries([...all].map(([name, values]) => {
    const sorted = values.sort((a, b) => a - b);
    const middle = sorted.length >> 1;
    const median = sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
    return [name, { median, least: sorted[0]!, most: sorted.at(-1)! }];
  }));
}

if (import.meta.main) {
  const [test, home, of] = process.argv.slice(2) as [string, string, string];
  const results = readdirSync(home, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(`${test}.json`)).sort()
    .map((file) => JSON.parse(readFileSync(join(home, file), "utf8")) as Result).sort((a, b) => a.at.localeCompare(b.at));
  const passed = results.filter(({ pass }) => pass).length;
  const runs = results.map(({ at, host, pass, numbers }) => ({ at, host, pass, numbers }));
  console.log(JSON.stringify({
    test, what: `${of} runs, each on a GitHub server of its own`, run: results[0]?.run, commit: process.env.GITHUB_SHA?.slice(0, 7), virtax: results[0]?.virtax,
    passed, of: Number(of), numbers: spreadOf(runs), runs,
  }, null, 2));
  if (passed !== Number(of)) {
    console.error(`${passed} of ${of} passed, and ${results.length} left a result`);
    process.exitCode = 1;
  }
}
