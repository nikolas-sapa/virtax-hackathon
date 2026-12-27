// Reads what an agent asks of its model, and lets through only what stays between the two. The model's company can act for
// an agent: open a page, run code, call somebody's server. That would leave without a person's yes, and past this gateway.
//
// It knows the questions of the Claude API, `POST /v1/messages`, as documented in December 2026. What it does not know, it
// refuses: a new kind of tool must not be a new way out. https://platform.claude.com/docs/en/api/beta/messages/create

/** All that a question may have, but for `mcp_servers`, which are called, `container`, where the company runs code, and
 *  `billing_policy`, which can make somebody else pay. */
const FIELDS = new Set([
  "max_tokens", "messages", "model", "cache_control", "compaction", "context_management", "diagnostics", "fallback_credit_token", "fallbacks",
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

/** How many names of fields are written in `text`, which is JSON: one before each colon outside a string. */
function namesIn(text: string): number {
  let names = 0, inside = false;
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    if (inside && code === 92) at++; // a backslash, and what it stands before
    else if (code === 34) inside = !inside;
    else if (!inside && code === 58) names++;
  }
  return names;
}

/** What in a question would leave past us, or `undefined`. The question goes out as it came, to the last digit of a number. So
 *  one that could mean one thing to us and another to the model's company is refused as well. */
export function leavesPastUs(came: Buffer): string | undefined {
  let question: unknown, text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(came);
    question = JSON.parse(text);
  } catch {
    return "something that is not JSON";
  }
  if (!isObject(question)) return "something that is not a question";
  for (const [field, value] of Object.entries(question))
    if (!FIELDS.has(field) && value !== null && !(Array.isArray(value) && !value.length)) return `the field ${named(field)}`;
  const { tools } = question;
  if (tools !== undefined && tools !== null && !Array.isArray(tools)) return "a list of tools that is not a list";
  for (const tool of tools ?? []) {
    const leaves = toolThatLeaves(tool);
    if (leaves) return leaves;
  }
  // A tool can also be added in the middle of the conversation, and a picture or a document can be an address that the company
  // opens. Both are looked for everywhere, for they can be deep inside, such as in a tool's result. `ours`: the definition of a
  // tool, or what the model gave to one. That is the program's own matter, and may look like anything.
  let names = 0;
  const left: { each: unknown; ours: boolean }[] = [{ each: question, ours: false }];
  for (let next = left.pop(); next; next = left.pop()) {
    const { each, ours } = next;
    if (Array.isArray(each)) for (const inside of each) left.push({ each: inside, ours });
    if (!isObject(each)) continue;
    const { type } = each;
    if (!ours && type === "url") return "an address to open";
    // Such a thing is in a conversation only after the company has acted. The end of one could make it go on.
    if (!ours && (type === "mcp_tool_use" || (type === "server_tool_use" && !INSIDE.test(String(each["name"]))))) return `a use of the company's own tool ${named(each["name"])}`;
    const leaves = !ours && type === "tool_definition" ? toolThatLeaves(each["definition"]) : undefined;
    if (leaves) return leaves;
    for (const [name, inside] of Object.entries(each)) {
      names += 1;
      left.push({ each: inside, ours: ours || (each === question && name === "tools") || (type === "tool_definition" && name === "definition") || (type === "tool_use" && name === "input") });
    }
  }
  // Of two fields with one name we have seen the last, and somebody else may see the first.
  return names === namesIn(text) ? undefined : "a field that is there twice";
}
