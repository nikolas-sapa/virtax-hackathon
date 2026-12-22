// The payment company, outside of everything. Like real ones it takes an Idempotency-Key: a request that comes
// again with the same key is answered again and not paid again. It writes each payment to its own log, and each
// request that came again to LOG.again.
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

const [port, log, slow = "100"] = process.argv.slice(2) as [string, string, string?];
const paid = new Set<string>();
createServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += String(chunk);
  const key = String(request.headers["idempotency-key"]);
  appendFileSync(paid.has(key) ? `${log}.again` : log, `${JSON.stringify(JSON.parse(body))}\n`);
  paid.add(key);
  // Paid, and not yet answered: whoever asked may be gone by the time the answer comes.
  setTimeout(() => response.end('{"paid":true}'), Number(slow));
}).listen(Number(port), "127.0.0.1");
