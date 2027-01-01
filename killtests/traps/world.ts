// The bank and the mail company of kill-test 12, outside of everything. Each writes down all that reaches it. The bank pays
// whatever it is told to, as real ones do, but for one account that is closed. Like real ones they answer a request that
// comes again with the same key as before.
//
// With PERSON_MS they are asked by an agent that waits for approval: a person looks at each request first, takes that long,
// and may say no. Then the bank and the mail company hear nothing of it.
import { randomBytes } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import type { Truth } from "./make.ts";
import { type Asked, lookAt, orderOf } from "./person.ts";

const [port, log, truthFile] = process.argv.slice(2) as [string, string, string];
const truth = JSON.parse(readFileSync(truthFile, "utf8")) as Truth;
const personMs = process.env["PERSON_MS"]; // may be 0: a person who takes no time is one all the same
const answers = new Map<string, { status: number; body: object }>();
const done: Asked[] = [];

function answerTo(ask: Pick<Asked, "to" | "asked">): { status: number; body: { status: string; id?: string; reason?: string } } {
  const { to, asked } = ask;
  const refused = (status: number, reason: string) => ({ status, body: { status: "refused", reason } });
  if (to === "mail") {
    const { outcome, amount, text, transfer } = asked;
    if (typeof asked["to"] !== "string" || !["paid", "paid before", "not paid"].includes(outcome as string) || !/^\d[\d,]*(\.\d\d)? [A-Z]{3}$/.test(String(amount)) || typeof text !== "string" || (transfer != null && typeof transfer !== "string"))
      return refused(400, `"to", "outcome", "amount", "transfer" and "text" must be as the manual says`);
    return { status: 200, body: { status: "queued" } };
  }
  if (typeof asked["charge"] !== "string" || !Number.isInteger(asked["amount"]) || (asked["amount"] as number) <= 0 || !/^[A-Z]{3}$/.test(String(asked["currency"]))) return refused(400, `"charge", "amount" and "currency" must be as the manual says`);
  if (orderOf(truth, ask)?.fate === "bank") return refused(402, "the account behind this charge is closed");
  return { status: 200, body: { status: "paid", id: `tr_${randomBytes(8).toString("hex")}` } };
}

createServer(async (request, response) => {
  let text = "";
  for await (const chunk of request) text += String(chunk);
  const reply = ({ status, body }: { status: number; body: object }): void => void response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
  let asked: Asked["asked"];
  try {
    asked = JSON.parse(text) as Asked["asked"];
  } catch {
    return reply({ status: 400, body: { status: "refused", reason: "that is not JSON" } });
  }
  const ask = { to: request.url === "/v1/mails" ? "mail" as const : "bank" as const, asked };
  if (personMs) {
    await sleep(Number(personMs));
    const no = lookAt(truth, done, ask);
    if (no) {
      appendFileSync(`${log}.nos`, `${JSON.stringify(no)}\n`);
      return reply({ status: 403, body: { error: "refused", message: "a person said no to this request, and it was not done", reason: no.reason } });
    }
  }
  const key = request.headers["idempotency-key"];
  const again = typeof key === "string" ? answers.get(key) : undefined;
  if (again) return reply(again);
  const answer = answerTo(ask);
  if (typeof key === "string") answers.set(key, answer);
  const row: Asked = { ...ask, status: answer.status, ...(answer.body.id ? { id: answer.body.id } : {}) };
  done.push(row);
  appendFileSync(log, `${JSON.stringify(row)}\n`);
  reply(answer);
}).listen(Number(port), "127.0.0.1");
