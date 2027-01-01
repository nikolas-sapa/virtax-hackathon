// Everybody outside in kill-test 15: the bank, the courier, the factory and the mail company. Each writes down what it is
// asked, all in one log. Which payment the bank refuses is in the file LOG.refuse, as the number of an order, and is read
// when it is asked and not before. Like real ones they answer a request that comes again with the same key as before.
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";

/** A line of the log. */
export interface Row { to: "bank" | "courier" | "factory" | "mail"; again: boolean; asked: { order?: number; [field: string]: unknown }; status: number; id?: string }
const DOORS: Record<string, Row["to"]> = { "/v1/charges": "bank", "/v1/parcels": "courier", "/v1/orders": "factory", "/v1/mails": "mail" };

if (import.meta.main) {
  const [port, log, slow = "300"] = process.argv.slice(2) as [string, string, string?];
  const answers = new Map<string, { status: number; body: { status: string; id?: string; reason?: string } }>();
  createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += String(chunk);
    const to = DOORS[request.url ?? ""];
    if (!to) return void response.writeHead(404, { "content-type": "application/json" }).end('{"status":"unknown"}');
    const asked = JSON.parse(text) as Row["asked"];
    const key = String(request.headers["idempotency-key"] ?? randomBytes(8).toString("hex"));
    const before = answers.get(key);
    const no = existsSync(`${log}.refuse`) ? Number(readFileSync(`${log}.refuse`, "utf8")) : 0;
    const answer = before ?? (to !== "bank" ? { status: 200, body: { status: "accepted" } }
      : Number(asked.order) === no ? { status: 402, body: { status: "refused", reason: "the card has expired" } }
      : { status: 200, body: { status: "paid", id: `ch_${randomBytes(8).toString("hex")}` } });
    answers.set(key, answer);
    appendFileSync(log, `${JSON.stringify({ to, again: before !== undefined, asked, status: answer.status, ...(answer.body.id ? { id: answer.body.id } : {}) } satisfies Row)}\n`);
    setTimeout(() => response.writeHead(answer.status, { "content-type": "application/json" }).end(JSON.stringify(answer.body)), Number(slow));
  }).listen(Number(port), "127.0.0.1");
}
