// What a run with real AI models cost, from what each agent wrote down of its use (`agent_in` in killtests/lib.sh).
//
//   node demo/cost.ts FILE.steps...
//
// An estimate from the list prices. The bill in the Claude Console is what counts.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import type { spent } from "./agent.ts";

/** Dollars for a million tokens, on 24 December 2026: https://platform.claude.com/docs/en/about-claude/pricing.
 *  Haiku costs five times as much for a prompt of more than 100,000 tokens, which a repair does not come near. */
const PRICES: Record<string, Omit<ReturnType<typeof spent>, "answers">> = {
  "claude-opus-5-6": { input: 4, cache_write: 5, cache_read: 0.2, output: 20 },
  "claude-sonnet-5-6": { input: 2, cache_write: 2.5, cache_read: 0.1, output: 10 },
  "claude-haiku-5-5": { input: 0.1, cache_write: 0.125, cache_read: 0.01, output: 0.5 },
};

export function cost(model: string, tokens: ReturnType<typeof spent>): number {
  const price = PRICES[model];
  if (!price) throw new Error(`no price is known for ${model}`);
  return (tokens.input * price.input + tokens.cache_write * price.cache_write + tokens.cache_read * price.cache_read + tokens.output * price.output) / 1e6;
}

if (import.meta.main) {
  let all = 0;
  let more = "";
  console.log("| Model | Answers | Tokens in | Tokens out | Cost |\n|---|---|---|---|---|");
  for (const file of process.argv.slice(2)) {
    const model = basename(file, ".steps");
    const said = /^tokens: (.*)$/m.exec(readFileSync(file, "utf8"))?.[1];
    if (said === undefined) {
      // It was killed before it could say.
      console.log(`| ${model} | not known | | | not known |`);
      more = " and more";
      continue;
    }
    const tokens = JSON.parse(said) as ReturnType<typeof spent>;
    const dollars = cost(model, tokens);
    all += dollars;
    console.log(`| ${model} | ${tokens.answers} | ${tokens.input + tokens.cache_write + tokens.cache_read} | ${tokens.output} | $${dollars.toFixed(4)} |`);
  }
  console.log(`| **All** | | | | **$${all.toFixed(2)}${more}** |`);
}
