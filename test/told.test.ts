import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type Told, MARKS, keep, pass, put, render, shared } from "../demo/told.ts";

const ran = (id: string, command: string): string => JSON.stringify({ type: "assistant", message: { content: [{ type: "thinking", thinking: "" }, { type: "tool_use", id, name: "Bash", input: { command } }] } });
const heard = (id: string, content: unknown): string => JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content }] } });
const end = (result: string): string => JSON.stringify({ type: "result", result });
const first = [ran("a", "charge 1"), heard("a", "paid"), ran("b", "charge 2"), heard("b", "paid"), ran("c", "tell the warehouse"), heard("c", "packed"), end("All paid.")];
const second = [...first.slice(0, 3), heard("b", [{ type: "text", text: "refused" }]), end("One was refused.")];

test("what the AI ran and heard is kept word for word, and the two memories part where the answer became the true one", () => {
  const passes = [pass(first), pass(second)];
  assert.deepEqual(passes[1], { steps: [{ ran: "charge 1", heard: "paid" }, { ran: "charge 2", heard: "refused" }], said: "One was refused." });
  assert.equal(shared(passes), 1);
  assert.throws(() => pass([heard("nobody", "paid")]), /nobody asked/);
});

test("the page tells what each machine believed, who kept running, and all that left", () => {
  const results = mkdtempSync(join(tmpdir(), "undo-told-"));
  try {
    mkdirSync(join(results, "pick"));
    const four = (machine: string, sold: number[]) => JSON.stringify(Object.fromEntries(["shop", "warehouse", "buyer", "workshop"].map((name) =>
      [name, { machine: name === "buyer" ? "mch_same" : `mch_${machine}_${name}`, believes: { born: `born-${name}`, sold } }])));
    for (const [name, text] of [["pass-1.jsonl", first.join("\n")], ["pass-2.jsonl", second.join("\n")], ["before.json", four("old", [1, 2])], ["after.json", four("new", [1])],
      ["yes", "undo commit cp_1 eff_2"]] as const) writeFileSync(join(results, "pick", name), `${text}\n`);
    writeFileSync(join(results, "bank.jsonl"), `${JSON.stringify({ to: "bank", asked: { order: 2 }, status: 402 })}\n`);
    const page = render(keep(results, "stand-in", 2));
    assert.match(page, /\| warehouse \| `\{"sold":\[1,2\]\}` \| `\{"sold":\[1\]\}` \| yes \| yes \|/);
    assert.match(page, /\| buyer \| .* \| no, it kept running \| yes \|/);
    assert.match(page, /\| bank \| `\{"order":2\}` \| no \(402\) \|/);
    // The command that it was saved in was run once, and had two answers.
    assert.equal(page.split("charge 2").length, 2);
    assert.match(page, /refused\n```\n\nIts last word: "One was refused\."/);
    assert.ok(page.includes("undo commit cp_1 eff_2") && page.includes("tell the warehouse"));
    // Written twice, it is there once, and what people wrote around it stays.
    const whole = `Ours.\n\n${MARKS[0]}\n${MARKS[1]}\n\nOurs too.\n`;
    assert.equal(put(put(whole, page), page), put(whole, page));
    assert.ok(put(whole, page).startsWith("Ours.") && put(whole, page).endsWith("Ours too.\n"));
    assert.throws(() => put("no marks", page), /no place/);
  } finally {
    rmSync(results, { recursive: true });
  }
});

test("docs/agent-damage.md says what the kept run says, word for word", () => {
  const docs = join(import.meta.dirname, "..", "docs");
  const page = readFileSync(join(docs, "agent-damage.md"), "utf8");
  const told = JSON.parse(readFileSync(join(docs, "bench", "15-agent-damage.json"), "utf8")) as Told;
  assert.equal(put(page, render(told)), page, "write it again: node demo/told.ts page docs/bench/15-agent-damage.json docs/agent-damage.md");
});
