// A free stand-in for the model behind Claude Code, for the tests. The agent is the real one, as it comes: only the
// model's answers are ours. It speaks the streaming Messages API, and does the job of killtests/job.ts one request at a
// time. It remembers nothing: what it does next comes from the conversation alone, which is in the agent's memory, in
// the machine. So when the machine goes back and it does something else, the agent's memory went back.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { type Customer, customers } from "./job.ts";

interface Block { type: string; text?: string; name?: string; input?: { command?: string }; content?: string | Block[] }
interface Asked { model: string; messages: { role: string; content: string | Block[] }[]; tools?: { name: string }[] }
type Said = { text: string } | { command: string };

/** What the agent was answered so far, in order. */
export const answersIn = ({ messages }: Asked): string[] =>
  messages.flatMap(({ content }) => (typeof content === "string" ? [] : content.filter(({ type }) => type === "tool_result")))
    .map(({ content }) => (typeof content === "string" ? content : (content ?? []).map(({ text }) => text ?? "").join("")));

/** What the person asked of the agent, which stands in the conversation in front of all it did. */
const jobIn = ({ messages }: Asked): string =>
  messages.filter(({ role }) => role === "user").flatMap(({ content }) => (typeof content === "string" ? [content] : content.map(({ text }) => text ?? ""))).join("\n");

const post = (url: string, body: unknown): string => `curl -sS -H 'content-type: application/json' -d '${JSON.stringify(body)}' ${url}`;

/** For each customer a refund and then an e-mail that says what came of it, and a report at the end. */
export function next(answers: readonly string[], bank: string, mail: string): Said {
  const refunded = (at: number): boolean => /"status":\s*"refunded"/.test(answers[at * 2] ?? "");
  const idOf = (at: number): string | null => /"id":\s*"([^"]+)"/.exec(answers[at * 2] ?? "")?.[1] ?? null;
  const customer: Customer | undefined = customers[Math.floor(answers.length / 2)];
  if (customer && answers.length % 2 === 0) return { command: post(`${bank}/v1/refunds`, { charge: customer.charge, cents: customer.cents }) };
  if (customer) {
    const at = (answers.length - 1) / 2, done = refunded(at);
    return { command: post(`${mail}/v1/mails`, { to: customer.email, refunded: done, refund: idOf(at), text: done ? "Your money is on its way back." : "Your bank refused the refund. We will call you." }) };
  }
  if (answers.length === customers.length * 2) return { command: `printf '%s\\n' ${customers.map(({ name }, at) => `'${name} ${refunded(at) ? "refunded" : "refused"}'`).join(" ")} > /work/report.txt` };
  return { text: "Done." };
}

const contentOf = (said: Said, id: string): object =>
  "text" in said ? { type: "text", text: said.text } : { type: "tool_use", id: `toolu_${id}`, name: "Bash", input: { command: said.command, description: "The next step" } };

/** The same as the real model sends it: in pieces. */
function* events(asked: Asked, said: Said, id: string): Generator<{ type: string }> {
  const usage = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  yield { type: "message_start", message: { id: `msg_${id}`, type: "message", role: "assistant", model: asked.model, content: [], stop_reason: null, stop_sequence: null, usage } } as { type: string };
  const [block, delta] = "text" in said
    ? [{ type: "text", text: "" }, { type: "text_delta", text: said.text }]
    : [{ type: "tool_use", id: `toolu_${id}`, name: "Bash", input: {} }, { type: "input_json_delta", partial_json: JSON.stringify({ command: said.command, description: "The next step" }) }];
  yield { type: "content_block_start", index: 0, content_block: block } as { type: string };
  yield { type: "content_block_delta", index: 0, delta } as { type: string };
  yield { type: "content_block_stop", index: 0 } as { type: string };
  yield { type: "message_delta", delta: { stop_reason: "text" in said ? "end_turn" : "tool_use", stop_sequence: null }, usage } as { type: string };
  yield { type: "message_stop" };
}

/** Answers as the model would, with what `next` makes of the agent's answers so far, and of its job. While the file LOG.slow is there, it holds
 *  how many milliseconds each piece of an answer takes. */
export function serve(port: number, log: string, next: (answers: readonly string[], job: string) => Said): void {
  let count = 0;
  createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += String(chunk);
    const asked = JSON.parse(text) as Asked & { stream?: boolean };
    // The agent may ask for other things, such as a title for the conversation: those come without its tools.
    const working = asked.tools?.some(({ name }) => name === "Bash") ?? false;
    const answers = working ? answersIn(asked) : [];
    const said: Said = working ? next(answers, jobIn(asked)) : { text: "ok" };
    const id = `standin${String(++count).padStart(4, "0")}`;
    appendFileSync(log, `${JSON.stringify({ at: Date.now(), path: request.url, key: request.headers["x-api-key"], stream: asked.stream ?? false, size: text.length, working, answers, said })}\n`);
    // Claude Code asks for a whole answer when one in pieces broke off.
    if (!asked.stream) {
      const usage = { input_tokens: 1, output_tokens: 1 };
      response.writeHead(200, { "content-type": "application/json", "request-id": `req_${id}` });
      return void response.end(JSON.stringify({ id: `msg_${id}`, type: "message", role: "assistant", model: asked.model, content: [contentOf(said, id)], stop_reason: "text" in said ? "end_turn" : "tool_use", stop_sequence: null, usage }));
    }
    const slow = existsSync(`${log}.slow`) ? Number(readFileSync(`${log}.slow`, "utf8")) : 0;
    response.writeHead(200, { "content-type": "text/event-stream", "request-id": `req_${id}` });
    for (const event of events(asked, said, id)) {
      if (slow) await new Promise((done) => setTimeout(done, slow));
      response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    }
    response.end();
  }).listen(port, "127.0.0.1");
}

if (import.meta.main) {
  const [port, log, bank, mail] = process.argv.slice(2) as [string, string, string, string];
  serve(Number(port), log, (answers) => next(answers, bank, mail));
}
