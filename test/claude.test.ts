// The stand-in for the agent's model: it knows only the conversation, so what it does next shows what the agent remembers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { answersIn, next } from "../killtests/claude.ts";

const PAID = '{"status":"refunded","id":"x"}', REFUSED = '{"status":"refused"}', QUEUED = '{"status":"queued"}';
const command = (answers: string[]): string => {
  const said = next(answers, "https://bank", "https://mail");
  return "command" in said ? said.command : said.text;
};

test("a refund that was refused makes it write another e-mail and another report", () => {
  assert.match(command([]), /ch_ada_4417.*bank\/v1\/refunds$/);
  assert.match(command([PAID, QUEUED, PAID]), /bruno@.*"refunded":true,"refund":"x".*mail\/v1\/mails$/);
  assert.match(command([PAID, QUEUED, REFUSED]), /bruno@.*"refunded":false,"refund":null/);
  assert.match(command([PAID, QUEUED, REFUSED, QUEUED, PAID, QUEUED]), /'Ada refunded' 'Bruno refused' 'Chiara refunded' > \/work\/report\.txt$/);
  assert.equal(command([PAID, QUEUED, PAID, QUEUED, PAID, QUEUED, ""]), "Done.");
});

test("it finds the answers in a conversation, however they are written", () => {
  const messages = [{ role: "user", content: "the job" }, { role: "assistant", content: [{ type: "text", text: "yes" }] },
    { role: "user", content: [{ type: "tool_result", content: PAID }] }, { role: "user", content: [{ type: "tool_result", content: [{ type: "text", text: QUEUED }] }] }];
  assert.deepEqual(answersIn({ model: "m", messages }), [PAID, QUEUED]);
});
