// The stand-in website of the load test. Says "ok" to everything: the same server, plain HTTP on one
// port for the gateway to ask, HTTPS on another for the plain loop that calls it as itself.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createServer as createTlsServer } from "node:https";

const [httpPort, httpsPort, keyPath, certPath] = process.argv.slice(2) as [string, string, string, string];
const ok = (_request: unknown, response: { end: (text: string) => void }): void => response.end("ok");
createServer(ok).listen(Number(httpPort), "127.0.0.1");
createTlsServer({ key: readFileSync(keyPath), cert: readFileSync(certPath) }, ok).listen(Number(httpsPort), "127.0.0.1");
