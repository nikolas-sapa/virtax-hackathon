// Runs the JavaScript on standard input inside the running shop, through node's debugger. The shop is not restarted.
import { text } from "node:stream/consumers";

const [target] = (await (await fetch(`http://127.0.0.1:${process.env["INSPECT"] ?? 9229}/json`)).json()) as { webSocketDebuggerUrl: string }[];
const socket = new WebSocket(target!.webSocketDebuggerUrl);
await new Promise((done, failed) => { socket.onopen = done; socket.onerror = failed; });
const answer = new Promise<string>((done) => { socket.onmessage = ({ data }) => done(String(data)); });
socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: await text(process.stdin) } }));
const { result } = JSON.parse(await answer) as { result?: { exceptionDetails?: { exception?: { description?: string } } } };
socket.close();
if (!result || result.exceptionDetails) {
  console.error(result?.exceptionDetails?.exception?.description ?? "the shop did not take it");
  process.exitCode = 1;
}
