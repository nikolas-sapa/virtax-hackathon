// The agent's loop, with a stand-in for the model and a real process for the shop. What a real model does with it is
// not tested here: that is `AGENT=yes killtests/04-three-copies.sh`, with credentials.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { output, repair, spent } from "../demo/agent.ts";
import { cost } from "../demo/cost.ts";
import { standIn } from "../killtests/model.ts";

const answering = (answer: object) => createServer((request, response) => {
  request.resume();
  response.setHeader("content-type", "application/json").end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "x", usage: {}, ...answer }));
});
async function client(t: { after(done: () => void): void }, server: ReturnType<typeof createServer>): Promise<Anthropic> {
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return new Anthropic({ apiKey: "none", baseURL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, maxRetries: 0 });
}

test("the agent looks into a running process, changes it, and is told what came of each step", async (t) => {
  const code = 'globalThis.shop = { cents: Number, key: String }; process.on("message", () => process.send(shop.cents("1,50")));';
  const shop = spawn(process.execPath, ["--inspect=127.0.0.1:0", "-e", code], { stdio: ["ignore", "ignore", "pipe", "ipc"] });
  t.after(() => shop.kill());
  const [said] = (await once(shop.stderr!, "data")) as [Buffer];
  const port = /127\.0\.0\.1:(\d+)/.exec(String(said))![1]!;
  const live = join(import.meta.dirname, "../demo/live.ts");
  const asked: { messages: { content: unknown }[] }[] = [];
  const model = await client(t, standIn(asked));
  const tried = () => repair(model, {
    status: async () => "jammed",
    run: (javascript) => output("sh", ["-c", `echo ${Buffer.from(javascript).toString("base64")} | base64 -d | node ${live}`], { ...process.env, INSPECT: port }),
  }, () => {});
  assert.equal(await tried(), "It is repaired, says the stand-in.");
  assert.match(JSON.stringify(asked[1]!.messages.at(-1)), /Error: cents,key.*The shop's status: jammed/);
  shop.send("?");
  assert.deepEqual((await once(shop, "message"))[0], 150);
  // Each request carries the earlier ones unchanged: the API refuses a history that was edited.
  assert.deepEqual(asked[2]!.messages.slice(0, 3), asked[1]!.messages);
});

test("each model is asked in the way it takes, and what it used is counted", async (t) => {
  const asked: { model?: string; fallbacks?: string }[] = [];
  const model = await client(t, createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += String(chunk);
    asked.push(JSON.parse(body));
    response.setHeader("content-type", "application/json").end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "x", stop_reason: "end_turn", content: [], usage: { input_tokens: 3, cache_read_input_tokens: 5, output_tokens: 7 } }));
  }));
  const shop = { status: async () => "jammed", run: async () => "" };
  const tokens = spent();
  for (const name of ["claude-opus-5-6", "claude-haiku-5-5"]) await repair(model, shop, () => {}, name, tokens);
  assert.deepEqual(asked.map((request) => [request.model, request.fallbacks]), [["claude-opus-5-6", "default"], ["claude-haiku-5-5", undefined]]);
  assert.deepEqual(tokens, { answers: 2, input: 6, cache_write: 0, cache_read: 10, output: 14 });
});

test("what a run cost is worked out from the prices of each kind of token", () => {
  const million = { answers: 1, input: 1e6, cache_write: 1e6, cache_read: 1e6, output: 1e6 };
  assert.deepEqual(["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"].map((model) => cost(model, million).toFixed(3)), ["29.200", "14.600", "0.735"]);
  assert.throws(() => cost("claude-unknown", million), /no price is known/);
});

for (const [stop_reason, why] of [["max_tokens", "cut off"], ["refusal", "declined"]] as const)
  test(`a call in an answer that was ${why} never runs`, async (t) => {
    const model = await client(t, answering({ stop_reason, content: [{ type: "tool_use", id: "t", name: "run_in_shop", input: { javascript: "half of" } }] }));
    await assert.rejects(repair(model, { status: async () => "jammed", run: () => assert.fail("it ran") }, () => {}), new RegExp(stop_reason));
  });
