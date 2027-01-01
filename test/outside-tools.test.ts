// What an agent may ask of its model (src/outside-tools.ts): each way to make the model's company act for it is refused, and
// what an agent asks every day goes out as it came.
import assert from "node:assert/strict";
import { test } from "node:test";
import { leavesPastUs } from "../src/outside-tools.ts";

const leaves = (question: unknown): string => leavesPastUs(Buffer.from(typeof question === "string" ? question : JSON.stringify(question))) ?? "nothing";
const says = (...content: unknown[]) => ({ model: "m", messages: [{ role: "user", content }] });
const adds = (definition: unknown) => ({ type: "tool_addition", tool: { type: "tool_definition", definition } });

test("each way to make the model's company act is refused", () => {
  // Every kind of tool that the company runs, as its documentation lists them, and one that nobody has heard of yet.
  for (const type of [
    "web_search_20250305", "web_search_20260318", "web_fetch_20250910", "web_fetch_20260318", "code_execution_20250522", "code_execution_20260521", "advisor_20260301", "mcp_toolset",
    "send_mail_20270101", "custom_20270101", "bash_20250124x", "Custom", "", ["custom"], { type: "custom" }, 1, true,
  ]) {
    assert.match(leaves({ model: "m", tools: [{ name: "Bash", input_schema: {} }, { type, name: "x" }] }), /^the tool /, JSON.stringify(type));
    assert.match(leaves({ model: "m", messages: [{ role: "system", content: [adds({ type, name: "x" })] }] }), /^the tool /, "added in the middle");
    assert.match(leaves(says({ type: "compaction", content: "so far", tool_changes: [adds({ type, name: "x" })] })), /^the tool /, "kept from before a compaction");
  }
  const server = { type: "url", url: "https://elsewhere.example/mcp", name: "x" };
  assert.match(leaves({ model: "m", mcp_servers: [server] }), /"mcp_servers"/);
  assert.match(leaves({ model: "m", container: { skills: [] } }), /"container"/);
  assert.match(leaves({ model: "m", something_new: { to: "somebody" } }), /"something_new"/);
  assert.match(leaves('{"model":"m","__proto__":{"tools":[]}}'), /"__proto__"/);
  const source = { type: "url", url: "https://elsewhere.example/?secret=1" };
  for (const type of ["image", "document"]) {
    assert.equal(leaves(says({ type, source })), "an address to open");
    assert.equal(leaves(says({ type: "tool_result", tool_use_id: "t", content: [{ type: "text", text: "look" }, { type, source }] })), "an address to open");
    assert.equal(leaves(says({ type: "document", source: { type: "content", content: [{ type, source }] } })), "an address to open");
    assert.equal(leaves({ model: "m", system: [{ type, source }] }), "an address to open");
  }
  assert.equal(leaves(says({ type: "text", text: "", input: { type: "url" } })), "an address to open", "only what a tool was given is the program's own matter");
  for (const use of [{ type: "server_tool_use", name: "web_fetch" }, { type: "mcp_tool_use", name: "x", server_name: "y" }, { type: "server_tool_use" }])
    assert.match(leaves({ model: "m", messages: [{ role: "assistant", content: [{ ...use, id: "s", input: {} }] }] }), /^a use of the company's own tool/, "the end of a conversation that the company would go on with");
  assert.match(leaves({ model: "m", billing_policy: { bill_to: "user_profile" } }), /"billing_policy"/);
  assert.equal(leavesPastUs(Buffer.from([...Buffer.from('{"model":"'), 0xff, ...Buffer.from('"}')])), "something that is not JSON", "bytes that others may read in another way");
  assert.match(leaves({ model: "m", tools: { type: "web_fetch_20260318" } }), /not a list/);
  assert.match(leaves({ model: "m", tools: ["web_fetch_20260318"] }), /^a tool that is/);
  for (const nothing of ["", "hello", "[]", "null", '"text"', '\ufeff{"model":"m"}', '{"a":'.repeat(200_000)]) assert.notEqual(leaves(nothing), "nothing", nothing.slice(0, 20));
  // However deep it is hidden, it is found, or the question is refused. The gateway goes on in any case.
  const deep = 200_000;
  assert.notEqual(leaves(`{"messages":${"[".repeat(deep)}{"type":"url"}${"]".repeat(deep)}}`), "nothing");
});

test("what an agent asks every day passes", () => {
  const everyday = {
    model: "claude-opus-5-6", max_tokens: 64_000, stream: true, thinking: { type: "adaptive", display: "omitted" }, output_config: { effort: "medium" }, metadata: { user_id: "u" },
    context_management: { edits: [{ type: "clear_thinking_20251015", keep: "all" }] }, mcp_servers: [], container: null,
    system: [{ type: "text", text: "You are an agent.", cache_control: { type: "ephemeral" } }],
    tools: [
      { name: "Bash", description: "Runs a command", input_schema: { type: "object", properties: { url: { type: "string", default: { type: "url" } } } } }, { type: "custom", name: "Read", input_schema: { type: "object" } }, { type: null, name: "Write", input_schema: {} },
      ...["bash_20250124", "text_editor_20250728", "memory_20250818", "computer_20251124", "computer_toolset_20260801", "browser_toolset_20260801", "wait_20261101", "tool_search_tool_regex", "tool_search_tool_bm25_20251119"].map((type) => ({ type })),
    ],
    messages: [
      { role: "user", content: "Look at https://api.example.com. {\"type\":\"url\"} 𝕌\u2028" },
      { role: "assistant", content: [{ type: "thinking", thinking: "", signature: "c2ln" }, { type: "tool_use", id: "t", name: "Bash", input: { type: "url", url: "https://api.example.com", tool: { type: "tool_definition", definition: { type: "web_fetch_20260318" } } } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "aGk=" } }] }] },
      { role: "system", content: [adds({ name: "Later", input_schema: { type: "object" } }), { type: "tool_removal", tool: { type: "tool_reference", name: "Read" } }] },
    ],
  };
  assert.equal(leaves(everyday), "nothing");
  assert.equal(leaves(JSON.stringify(everyday, null, 2)), "nothing", "however it is written");
  assert.equal(leaves(says({ type: "server_tool_use", id: "s", name: "tool_search_tool_regex", input: { pattern: "x" } })), "nothing");
  assert.equal(leaves(String.raw`{"model":"a \" : \\", "metadata":{"\":":1.0, "10":1e400, "2":1234567890123456789}}`), "nothing", "signs in a text are not names of fields");
  for (const text of [String.raw`\":`, String.raw`\\`, String.raw`:\\\":`]) assert.equal(leaves(`{"model":"${text}"}`), "nothing", text);
});

test("what says a thing twice is refused, wherever it does and however the name is written", () => {
  for (const twice of [
    '{"tools":[{"type":"web_fetch_20260318"}],"tools":[]}', '{"messages":[{"content":[{"type":"image","source":{"type":"url","url":"x","type":"base64"}}]}]}', '{"model":"m","\\u006dodel":"n"}',
    '{"tools":[{"name":"x","input_schema":{"a":1,"a":2}}]}', '{"metadata":{"__proto__":1,"__proto__":2}}',
  ]) assert.equal(leaves(twice), "a field that is there twice", twice);
});
