// Asks a website at once, for a program in an agent's machine: the request goes out and its true answer comes back, in
// pieces when it comes in pieces. For what can be neither held nor guessed, such as a question to an AI model.
//
// This is a hole in "nothing leaves until a person commits". What is asked here has left, also when it was asked on a
// history that is undone. So only the requests that the route names go out (`Route.atOnce`), each is written down
// before its first byte does, and `undo review` says how many there were. The credential is added here: the machine
// never has it.
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import https from "node:https";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Refused, type Web } from "./ledger.ts";
import { type Route, credential, crashPoint } from "./sender.ts";
import type { Store } from "./store.ts";

/** Longer than an agent's whole conversation, pictures included. It passes through, and is never kept here. */
const LARGEST = 32 * 1024 * 1024;
/** A model can think for minutes before it says anything. */
const SILENCE_MS = 15 * 60_000;
/** Of the website's own connection to us, or a session that is ours and not the program's. */
const NOT_PASSED_ON = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "trailer", "proxy-authenticate", "set-cookie"]);

type Reply = (response: ServerResponse, status: number, body: unknown) => void;

export async function askAtOnce(store: Store, site: string, route: Route, machine: string, web: Web, request: IncomingMessage, response: ServerResponse, reply: Reply): Promise<void> {
  const url = new URL(new URL(route.url).origin + web.path);
  if (!route.atOnce?.includes(`${web.method} ${url.pathname}`))
    return reply(response, 403, { error: "not-allowed", message: `${site} is asked at once, and only for: ${route.atOnce?.join(", ")}` });
  const tooLarge = new Refused("too-large", `a request may have ${LARGEST} bytes`);
  const length = request.headers["content-length"];
  if (Number(length ?? 0) > LARGEST) throw tooLarge;
  store.run({ do: "ask-at-once", machine, what: `${web.method} ${site}${url.pathname}` });
  crashPoint("after-asked-at-once");

  let size = 0;
  const counted = new Transform({
    transform: (chunk: Buffer, _, next) => ((size += chunk.length) > LARGEST ? next(tooLarge) : next(null, chunk)),
  });
  const sent = (url.protocol === "https:" ? https : http).request(url, { method: web.method, headers: { ...web.headers, ...(length ? { "content-length": length } : {}), ...credential(route) }, agent: false });
  // The program gave up, or its machine is gone: nobody reads the rest, and a model's answer costs money.
  response.once("close", () => sent.destroy());
  sent.setTimeout(SILENCE_MS, () => sent.destroy(new Error(`${site} said nothing for ${SILENCE_MS / 60_000} minutes`)));
  try {
    const answered = new Promise<IncomingMessage>((done, failed) => {
      sent.once("response", done).once("error", failed);
      // Node says nothing but "close" when the answer is one it does not take, such as 101.
      sent.once("close", () => failed(new Error("closed without an answer")));
    });
    // An answer may come before all is sent, such as a refusal: then what is left to send matters to nobody.
    const answer = await Promise.race([answered, pipeline(request, counted, sent).then(() => answered)]);
    const headers = Object.fromEntries(Object.entries(answer.headers).filter(([name]) => !NOT_PASSED_ON.has(name)));
    response.writeHead(answer.statusCode!, { ...headers, connection: "close" }).flushHeaders();
    // Broken off on that side, it breaks off on this one: half an answer must not look like a whole one.
    await pipeline(answer, response);
  } catch (error) {
    if (response.headersSent || response.destroyed) return void response.destroy();
    if (error === tooLarge) throw error;
    console.error(`${site} was asked at once and did not answer: ${(error as Error).message}`);
    reply(response, 502, { error: "no-answer", message: `${site} did not answer` });
  }
}
