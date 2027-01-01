// The payment company, outside of everything. Like real ones it takes an Idempotency-Key: a request that comes
// again with the same key is answered again and not paid again. It writes each payment to its own log, and each
// request that came again to LOG.again.
//
// At /v1/charges it also looks at the card. A payment gets an id that nobody can guess, and a card that is declined
// goes to LOG.declined. At /late/v1/charges it says "paid" to every card at once, and only LOG.declined says which was not:
// the no comes later, as with many ways to pay. At /v1/parcels it is the company that sends the parcels, and writes LOG.parcels.
import { randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

export const DECLINED = "4000000000000002";

if (import.meta.main) {
  const [port, log, slow = "100"] = process.argv.slice(2) as [string, string, string?];
  const answers = new Map<string, { status: number; body: unknown }>();
  createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += String(chunk);
    // Without a key, each request is a new one.
    const key = String(request.headers["idempotency-key"] ?? randomBytes(8).toString("hex"));
    const asked = JSON.parse(text) as { card?: string };
    let answer = answers.get(key);
    if (answer) appendFileSync(`${log}.again`, `${JSON.stringify(asked)}\n`);
    else {
      const id = `ch_${randomBytes(8).toString("hex")}`;
      const [file, record, status, body] =
        request.url === "/v1/parcels" ? [`${log}.parcels`, asked, 200, { status: "sent" }] as const
        : request.url === "/late/v1/charges" ? [asked.card === DECLINED ? `${log}.declined` : log, { ...asked, id }, 200, { status: "paid", id }] as const
        : request.url !== "/v1/charges" ? [log, asked, 200, { paid: true }] as const
        : asked.card === DECLINED ? [`${log}.declined`, asked, 402, { status: "declined" }] as const
        : [log, { ...asked, id }, 200, { status: "paid", id }] as const;
      appendFileSync(file, `${JSON.stringify(record)}\n`);
      answers.set(key, (answer = { status, body }));
    }
    // Paid, and not yet answered: whoever asked may be gone by the time the answer comes.
    setTimeout(() => response.writeHead(answer.status, { "content-type": "application/json" }).end(JSON.stringify(answer.body)), Number(slow));
  }).listen(Number(port), "127.0.0.1");
}
