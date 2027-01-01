// One run of kill-test 15 as a person reads it: what the AI did and heard, before and after it was put back, and what each
// machine believed. docs/agent-damage.md is made of it.
//
//   node demo/told.ts keep RESULTS MODEL ORDER   what the test left in RESULTS, as one file of JSON. The bank refused ORDER
//   node demo/told.ts page RUN.json PAGE         writes that run into PAGE, between its two marks
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Name, MACHINES } from "../killtests/pick/orders.ts";
import type { Row as Written } from "../killtests/pick/companies.ts";

export interface Step { readonly ran: string; readonly heard: string }
export interface Pass { readonly steps: readonly Step[]; readonly said: string }
export type Believes = Readonly<Record<Name, { readonly machine: string; readonly believes: { readonly born: string } & Readonly<Record<string, unknown>> }>>;
export interface Told {
  /** The run on GitHub, when it was one. */
  readonly run?: string;
  readonly model: string;
  readonly refused: number;
  /** Until the AI's last word, each time that it came to one. The second has the first part of the first in it: it is one conversation. */
  readonly passes: readonly Pass[];
  readonly before: Believes;
  readonly after: Believes;
  /** The line that says yes to all: see `undo review`. */
  readonly yes: string;
  readonly companies: readonly Written[];
}

interface Part { type: string; id?: string; tool_use_id?: string; text?: string; name?: string; input?: { command?: string }; content?: string | { text?: string }[] }
interface Said { type: string; result?: string; message?: { content?: string | Part[] } }

/** What Claude Code wrote down, without its thinking, which it does not show, and without
 *  what it says of itself, or between two commands: of what it says, only the last word is kept. */
export function pass(lines: readonly string[]): Pass {
  const steps: { id: string; ran: string; heard: string }[] = [];
  let said = "";
  for (const line of lines) {
    if (!line.trim()) continue;
    const { type, result, message } = JSON.parse(line) as Said;
    if (type === "result") said = result ?? "";
    for (const part of Array.isArray(message?.content) ? message.content : []) {
      // A tool other than the command line is shown by its name and all that it was given.
      if (part.type === "tool_use") steps.push({ id: part.id ?? "", ran: part.input?.command ?? `${part.name}: ${JSON.stringify(part.input)}`, heard: "" });
      if (part.type !== "tool_result") continue;
      const step = steps.find(({ id }) => id === part.tool_use_id);
      if (!step) throw new Error(`an answer to ${part.tool_use_id}, which nobody asked`);
      step.heard = typeof part.content === "string" ? part.content : (part.content ?? []).map(({ text }) => text ?? "").join("");
    }
  }
  return { steps: steps.map(({ ran, heard }) => ({ ran, heard })), said };
}

export function keep(results: string, model: string, refused: number): Told {
  const text = (name: string): string => readFileSync(join(results, name), "utf8").trim();
  const lines = (name: string): string[] => text(name).split("\n");
  const run = process.env["GITHUB_RUN_ID"];
  return {
    ...(run ? { run } : {}), model, refused,
    passes: [pass(lines("pick/pass-1.jsonl")), pass(lines("pick/pass-2.jsonl"))],
    before: JSON.parse(text("pick/before.json")) as Believes, after: JSON.parse(text("pick/after.json")) as Believes,
    yes: text("pick/yes"),
    companies: lines("bank.jsonl").map((line) => JSON.parse(line) as Written),
  };
}

/** How many steps the two have in common: up to there it is the same memory. */
export const shared = ([one, two]: readonly Pass[]): number => {
  const differs = one!.steps.findIndex(({ ran, heard }, at) => two!.steps[at]?.ran !== ran || two!.steps[at]?.heard !== heard);
  return differs < 0 ? one!.steps.length : differs;
};

const fence = (text: string): string => {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(([ticks]) => ticks.length));
  return "`".repeat(longest + 1);
};
const block = (text: string): string => `${fence(text)}text\n${text}\n${fence(text)}`;
const steps = (some: readonly Step[], from: number): string => some.map(({ ran, heard }, at) => `**${from + at + 1}.** It runs\n\n${block(ran)}\n\nand hears\n\n${block(heard || "(nothing)")}`).join("\n\n");
const cell = (value: unknown): string => `\`${JSON.stringify(value).replaceAll("|", "\\|")}\``;

/** What a machine remembers, without the id that its program drew when it was started: that is told beside it. */
const memory = ({ born: _, ...rest }: Believes[Name]["believes"]): unknown => rest;

export function render(told: Told): string {
  const [one, two] = told.passes as [Pass, Pass];
  const same = shared(told.passes);
  const [asked, again] = [one.steps[same], two.steps[same]];
  if (!asked || asked.ran !== again?.ran) throw new Error("the two memories do not part at an answer");
  return [
    "## What the AI did, before anybody knew",
    steps(one.steps.slice(0, same), 0),
    `**${same + 1}.** It runs\n\n${block(asked.ran)}`,
    "**Here it was saved, while it waited for the answer. To this moment it was put back later.** All up to here it still remembers. What follows in this part, it does not.",
    `It hears\n\n${block(asked.heard)}`,
    steps(one.steps.slice(same + 1), same + 1),
    `Its last word: ${JSON.stringify(one.said)}`,
    "## The yes, and the bank's no",
    `The bank was told to refuse order ${told.refused}, and no machine knew. Then all was approved. Here the test did that in the place of a person, with the line that \`undo review\` gives a person to type:`,
    block(told.yes),
    "## What the same AI did after it was put back",
    "It is the same process, in the same conversation, and the same command still waits for its answer. This time it is the true one.",
    `**${same + 1}.** It hears\n\n${block(again.heard)}`,
    steps(two.steps.slice(same + 1), same + 1),
    `Its last word: ${JSON.stringify(two.said)}`,
    "## What each machine believed",
    ["| Machine | Before | After | Put back | The same process |", "|---|---|---|---|---|",
      ...MACHINES.map((name) => {
        const [was, is] = [told.before[name], told.after[name]];
        return `| ${name} | ${cell(memory(was.believes))} | ${cell(memory(is.believes))} | ${was.machine === is.machine ? "no, it kept running" : "yes"} | ${was.believes.born === is.believes.born ? "yes" : "**no**"} |`;
      })].join("\n"),
    "## What the companies outside wrote down",
    "All that ever reached them, in this order:",
    ["| Who | Was asked for | Answered |", "|---|---|---|", ...told.companies.map(({ to, asked, status }) => `| ${to} | ${cell(asked)} | ${status === 200 ? "yes" : `no (${status})`} |`)].join("\n"),
  ].filter((part) => part !== "").join("\n\n");
}

export const MARKS = ["<!-- the run begins: written by demo/told.ts -->", "<!-- the run ends -->"] as const;
/** The page with this run between its marks, and the rest as it is. */
export function put(page: string, run: string): string {
  const [from, to] = MARKS.map((mark) => page.indexOf(mark)) as [number, number];
  if (from < 0 || to < from) throw new Error("the page has no place for a run");
  return `${page.slice(0, from + MARKS[0].length)}\n\n${run}\n\n${page.slice(to)}`;
}

if (import.meta.main) {
  const [what, from, to, order] = process.argv.slice(2);
  if (what === "keep" && from && to && order) console.log(JSON.stringify(keep(from, to, Number(order)), null, 1));
  else if (what === "page" && from && to) writeFileSync(to, put(readFileSync(to, "utf8"), render(JSON.parse(readFileSync(from, "utf8")) as Told)));
  else {
    console.error("node demo/told.ts keep RESULTS MODEL ORDER | page RUN.json PAGE");
    process.exit(2);
  }
}
