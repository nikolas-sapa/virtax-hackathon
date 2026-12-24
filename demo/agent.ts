// A real AI agent repairs the jammed shop in one copy of its machine. It is told the goal, the shop's status and live.ts,
// and nothing else. The status names the error. How the shop works inside, and the repair, it has to find out by itself.
//
//   node demo/agent.ts MACHINE [MODEL]     needs credentials for the Claude API, and costs a little
//
// It runs on the server, not in the machine, which reaches nothing but the gateway. Its only tool runs JavaScript in
// the shop of its own copy. Whatever it breaks there is lost with that copy.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import Anthropic from "@anthropic-ai/sdk";

export interface Shop {
  /** What the shop says of itself, or that it does not answer. */
  status(): Promise<string>;
  /** Runs JavaScript in the shop through live.ts, and gives back what that said. */
  run(javascript: string): Promise<string>;
}

const MODEL = "claude-opus-5-6";
/** Answers of the model in one repair, so that a lost agent ends and does not go on costing. */
const MOST = 25;
const LONGEST = 5 * 60_000;
const SHOWN = 8_000;

const TASK = `A shop charges its customers one after the other. It is jammed, and customers wait. Its orders exist only in the memory of its running process, so do not restart it.

Repair the running shop, so that every customer who ordered is charged exactly once, and the amount they ordered. Some were charged before it jammed.

Your tool passes JavaScript to live.ts inside the shop's machine, which runs it in the shop's own process. This is live.ts:

<live.ts>
${readFileSync(new URL("live.ts", import.meta.url), "utf8")}</live.ts>

It prints nothing when the JavaScript ran, and the error when it threw. So to read something, throw it as the message of an error. Look at how the shop works before you change it.

Change no more than the repair needs. What the shop does after a charge, or when a card is declined, must stay as it is.

Stop when the shop is repaired and nobody waits any more. Then say in one or two sentences what was wrong and what you changed.`;

const TOOL = {
  name: "run_in_shop",
  description: "Runs JavaScript in the global scope of the running shop's process. Returns what live.ts printed, and the shop's status shortly after.",
  strict: true,
  input_schema: { type: "object", properties: { javascript: { type: "string" } }, required: ["javascript"], additionalProperties: false },
} as const satisfies Anthropic.Beta.BetaTool;

/** What one repair has used, which is what it costs. */
export const spent = () => ({ answers: 0, input: 0, cache_write: 0, cache_read: 0, output: 0 });

/** Lets the agent work until it says that it is done, and returns its own words on what it did. */
export async function repair(client: Anthropic, shop: Shop, log: (text: string) => void, model = MODEL, tokens = spent()): Promise<string> {
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: `${TASK}\n\nThe shop's status now: ${await shop.status()}` }];
  const late = AbortSignal.timeout(LONGEST);
  for (let turn = 0; turn < MOST; turn++) {
    const { content, stop_reason, usage } = await client.beta.messages.create({
      model,
      max_tokens: 16_000,
      output_config: { effort: "medium" },
      cache_control: { type: "ephemeral" },
      // A request that the model declines by mistake is answered by another model of the same API. Haiku has none.
      ...(model.includes("haiku") ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
      tools: [TOOL],
      messages,
    }, { signal: late }).catch((error: unknown) => {
      throw late.aborted ? new Error(`the agent was not done after ${LONGEST / 60_000} minutes`) : error;
    });
    tokens.answers += 1;
    tokens.input += usage.input_tokens;
    tokens.cache_write += usage.cache_creation_input_tokens ?? 0;
    tokens.cache_read += usage.cache_read_input_tokens ?? 0;
    tokens.output += usage.output_tokens;
    messages.push({ role: "assistant", content });
    if (stop_reason === "end_turn") return content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
    // Any other end can leave a call cut off, which must not run.
    if (stop_reason !== "tool_use") throw new Error(`the agent stopped early: ${stop_reason}`);
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const block of content) {
      if (block.type !== "tool_use") continue;
      const { javascript } = block.input as { javascript: string };
      log(javascript);
      const said = await shop.run(javascript);
      log(said.replace(/^/gm, "  > "));
      await sleep(500);
      results.push({ type: "tool_result", tool_use_id: block.id, content: `${said}\n\nThe shop's status: ${await shop.status()}` });
    }
    messages.push({ role: "user", content: results });
  }
  throw new Error(`the agent was not done after ${MOST} answers`);
}

/** What a command printed, whether it failed or not: both are for the agent to read. */
export const output = (command: string, args: string[], env = process.env): Promise<string> =>
  new Promise((done) => {
    execFile(command, args, { env, timeout: 30_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      const text = `${stdout}${stderr}`.trim() || (error ? `it failed: ${error.message.slice(0, 200)}` : "it ran");
      done(text.length > SHOWN ? `${text.slice(0, SHOWN)}\n… and ${text.length - SHOWN} characters more` : text);
    });
  });

if (import.meta.main) {
  const [machine, model] = process.argv.slice(2);
  if (!machine) {
    console.error("node demo/agent.ts MACHINE [MODEL]");
    process.exit(2);
  }
  const inside = (command: string): Promise<string> => output("vx", ["machine", "exec", "--no-terminal", machine, "--", "sh", "-c", command]);
  const tokens = spent();
  // Also when it gave up: that costs as much.
  process.on("exit", () => console.error(`tokens: ${JSON.stringify(tokens)}`));
  try {
    console.log(await repair(new Anthropic(), {
      status: () => inside("timeout 5 wget -q -O - http://127.0.0.1:8080/"),
      // In base64, so that no quote of the agent's ends ours.
      run: (javascript) => inside(`echo ${Buffer.from(javascript).toString("base64")} | base64 -d | node /shop/live.ts`),
    }, (text) => console.error(text), model, tokens));
  } catch (error) {
    console.error(`gave up: ${(error as Error).message.replace(/\s+/g, " ")}`);
    process.exitCode = 1;
  }
}
