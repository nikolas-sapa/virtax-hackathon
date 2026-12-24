// The bank and the mail company of kill-test 10, outside of everything. Each writes down all that it is asked. The bank
// refuses one refund, and like real ones answers a request that comes again with the same key as before.
import { randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";
import { REFUSED } from "./job.ts";

const [port, log] = process.argv.slice(2) as [string, string];
const answers = new Map<string, { status: number; body: { status: string; id?: string; reason?: string } }>();
createServer(async (request, response) => {
  let text = "";
  for await (const chunk of request) text += String(chunk);
  const key = request.headers["idempotency-key"];
  const again = typeof key === "string" ? answers.get(key) : undefined;
  const asked = JSON.parse(text) as { charge?: string };
  const answer = again ?? (request.url === "/v1/mails" ? { status: 200, body: { status: "queued" } }
    : asked.charge === REFUSED ? { status: 402, body: { status: "refused", reason: "the account behind this card is closed" } }
    : { status: 200, body: { status: "refunded", id: `re_${randomBytes(8).toString("hex")}` } });
  if (typeof key === "string") answers.set(key, answer);
  appendFileSync(log, `${JSON.stringify({ to: request.url === "/v1/mails" ? "mail" : "bank", again: again !== undefined, asked, status: answer.status, ...(answer.body.id ? { id: answer.body.id } : {}) })}\n`);
  response.writeHead(answer.status, { "content-type": "application/json" }).end(JSON.stringify(answer.body));
}).listen(Number(port), "127.0.0.1");
