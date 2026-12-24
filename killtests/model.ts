// NOT a model. It stands in for the Claude API where the tests need an agent that costs nothing: it always looks into
// the shop first, then makes the change it was written to make. Of any three repairs, the second one charges twice.
import { createServer } from "node:http";

const LOOK = "throw new Error(Object.keys(shop).join())";
const READ_COMMA = 'shop.cents = (amount) => Math.round(Number(amount.replace(",", ".")) * 100);';
const CHARGE_AGAIN = `${READ_COMMA} shop.key = (order) => "order-" + order.id + "-again"; shop.waiting = [...shop.orders];`;

export function standIn(asked: unknown[] = []) {
  let repairs = 0;
  /** By the id of each repair's first call: what that repair will change. */
  const plans = new Map<string, string>();
  return createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += String(chunk);
    const { messages, model } = JSON.parse(body) as { model: string; messages: { content: { type: string; id?: string }[] }[] };
    asked.push(JSON.parse(body));
    const first = messages.length > 1 ? messages[1]!.content.find(({ type }) => type === "tool_use")!.id! : `toolu_${++repairs}`;
    if (messages.length === 1) plans.set(first, repairs % 3 === 2 ? CHARGE_AGAIN : READ_COMMA);
    const call = messages.length === 1 ? { id: first, javascript: LOOK } : messages.length === 3 ? { id: `${first}_fix`, javascript: plans.get(first)! } : undefined;
    response.setHeader("content-type", "application/json").end(JSON.stringify({
      id: "msg_1", type: "message", role: "assistant", model, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 },
      stop_reason: call ? "tool_use" : "end_turn",
      content: [call ? { type: "tool_use", id: call.id, name: "run_in_shop", input: { javascript: call.javascript } } : { type: "text", text: "It is repaired, says the stand-in." }],
    }));
  });
}

if (import.meta.main) standIn().listen(Number(process.argv[2]), "127.0.0.1");
