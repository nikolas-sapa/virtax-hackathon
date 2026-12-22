// The outside world of the tests: writes down every request that arrives, and says ok.
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

const [port, log] = process.argv.slice(2) as [string, string];
createServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += String(chunk);
  appendFileSync(log, `${JSON.stringify({ key: request.headers["idempotency-key"], method: request.method, path: request.url, type: request.headers["content-type"], body })}\n`);
  response.end("ok");
}).listen(Number(port), "127.0.0.1");
