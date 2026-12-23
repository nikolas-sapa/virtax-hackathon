// The payment company of the guess test: it says paid, unless the card is the one it declines, and it writes
// down every request that reaches it, so the test can say that each program charged exactly once.
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

const [port, log] = process.argv.slice(2) as [string, string];
const DECLINES = "4000000000000002";
createServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += String(chunk);
  const said = (JSON.parse(body) as { card?: string }).card === DECLINES ? "declined" : "paid";
  appendFileSync(log, `${JSON.stringify({ at: Date.now(), key: request.headers["idempotency-key"], method: request.method, path: request.url, body, said })}\n`);
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify({ status: said }));
}).listen(Number(port), "127.0.0.1");
