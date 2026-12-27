// Reads what an agent asks of its model, and lets through only what stays between the two. The model's company can act for
// an agent: open a page, run code, call somebody's server. That would leave without a person's yes, and past this gateway.
//
// It knows the questions of the Claude API, `POST /v1/messages`, as documented in December 2026. What it does not know, it
// refuses: a new kind of tool must not be a new way out. https://platform.claude.com/docs/en/api/beta/messages/create

/** All that a question may have, but for `mcp_servers`, which are called, and `container`, where the company runs code. */
const FIELDS = new Set([
  "max_tokens", "messages", "model", "billing_policy", "cache_control", "compaction", "context_management", "diagnostics", "fallback_credit_token", "fallbacks",
  "inference_geo", "metadata", "output_config", "output_format", "resumption", "server_timeout_minutes", "service_tier", "speed", "stop_sequences", "stream", "system",
  "temperature", "thinking", "thread", "tool_choice", "tools", "top_k", "top_p",
]);
/** Tools that the program itself runs, in its machine. And the search in the list of tools that the question brings along:
 *  the company runs that one, and it reaches nothing else. */
const INSIDE = /^(custom|(bash|text_editor|computer|computer_toolset|browser_toolset|memory|wait)_\d{8}|tool_search_tool_(regex|bm25)(_\d{8})?)$/;

type Json = Readonly<Record<string, unknown>>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const named = (value: unknown): string => JSON.stringify(value)?.slice(0, 80) ?? "nothing";

function toolThatLeaves(tool: unknown): string | undefined {
  if (!isObject(tool)) return `a tool that is ${named(tool)}`;
  const { type } = tool;
  return type === undefined || type === null || (typeof type === "string" && INSIDE.test(type)) ? undefined : `the tool ${named(type)}`;
}

/** `body`: the question to send, which is what was read here and not what came. A question that says a thing twice could
 *  otherwise mean one thing to us and another to the model's company. `leaves`: what in it is refused. */
export function readQuestion(came: Buffer): { body: Buffer } | { leaves: string } {
  let question: unknown, text: string;
  try {
    question = JSON.parse(came.toString("utf8"));
    text = JSON.stringify(question);
  } catch {
    return { leaves: "something that is not JSON, or too deep to read" };
  }
  if (!isObject(question)) return { leaves: "something that is not a question" };
  for (const [field, value] of Object.entries(question))
    if (!FIELDS.has(field) && value !== null && !(Array.isArray(value) && !value.length)) return { leaves: `the field ${named(field)}` };
  const { tools, ...rest } = question;
  if (tools !== undefined && tools !== null && !Array.isArray(tools)) return { leaves: "a list of tools that is not a list" };
  for (const tool of tools ?? []) {
    const leaves = toolThatLeaves(tool);
    if (leaves) return { leaves };
  }
  // A tool can also be added in the middle of the conversation, and a picture or a document can be an address that the company
  // opens. Both are looked for everywhere, for they can be deep inside, such as in a tool's result.
  const left: unknown[] = [rest];
  while (left.length) {
    const each = left.pop();
    if (Array.isArray(each)) for (const inside of each) left.push(inside);
    if (!isObject(each)) continue;
    if (each["type"] === "url") return { leaves: "an address to open" };
    if (each["type"] === "tool_definition") {
      const leaves = toolThatLeaves(each["definition"]);
      if (leaves) return { leaves };
      continue;
    }
    // What the model gave to a tool is the program's own matter, and may look like anything.
    for (const [name, inside] of Object.entries(each)) if (!(each["type"] === "tool_use" && name === "input")) left.push(inside);
  }
  return { body: Buffer.from(text) };
}
