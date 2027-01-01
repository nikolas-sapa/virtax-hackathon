// Asks a website at once, for a program in an agent's machine: the request goes out and its true answer comes back, in
// pieces when it comes in pieces. For what can be neither held nor guessed, such as a question to an AI model.
//
// This is a hole in "nothing leaves until a person commits". What is asked here has left, also when it was asked on a
// history that is undone. So only the requests that the route names go out (`Route.atOnce`), each is written down
// before its first byte does, and `undo review` says how many there were. A question to the Claude API that asks the company
// itself to act, such as to open a page, is refused. The credential is added here: the machine
// never has it.
import { createHash } from "node:crypto";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import https from "node:https";
import { pipeline } from "node:stream/promises";
import { Refused, type Web } from "./ledger.ts";
import { leavesPastUs } from "./outside-tools.ts";
import { type Route, credential, crashPoint } from "./sender.ts";
import { shown } from "./show.ts";
import type { Store } from "./store.ts";

/** Longer than an agent's whole conversation. It is in our memory until it is answered, so a machine may have only so many
 *  under way. */
const LARGEST = 8 * 1024 * 1024;
export const UNDER_WAY = 16;
/** Where the Claude API takes questions: those are read before they leave, see src/outside-tools.ts. */
const QUESTIONS = "/v1/messages";
const underWay = new Map<string, number>();
/** A model can think for minutes before it says anything. */
const SILENCE_MS = 15 * 60_000;
/** Of the website's own connection to us, or a session that is ours and not the program's. */
const NOT_PASSED_ON = new Set(["connection", "keep-alive", "transfer-encoding", "upgrade", "trailer", "proxy-authenticate", "set-cookie"]);

/** The answers of the at-once asks that are over, by the key a retry was born with: a blind retry of the very same
 *  request under the same key is answered from what we kept, and the website does not hear it twice. At most this many,
 *  and none larger than `KEEP_BYTES`: they are in our memory alone, and the map forgets the oldest first. Killed, the
 *  map starts empty, and a retry then asks the website again. */
const KEPT = 64;
const KEEP_BYTES = 1024 * 1024;
const answers = new Map<string, Answer>();

/** What a website said, kept for a retry of the very same request: the head as the site said it, and at most `KEEP_BYTES`
 *  of the body. An answer that was longer, or broke off, is not kept, and a retry of it asks the website again. */
interface Answer { status: number; head: Record<string, string | string[] | undefined>; body: Buffer }

interface Door {
  read(request: IncomingMessage, largest: number): Promise<Buffer>;
  reply(response: ServerResponse, status: number, body: unknown): void;
}

export async function askAtOnce(store: Store, site: string, route: Route, machine: string, web: Web, request: IncomingMessage, response: ServerResponse, { read, reply }: Door): Promise<void> {
  const url = new URL(new URL(route.url).origin + web.path);
  if (!route.atOnce?.includes(`${web.method} ${url.pathname}`))
    return reply(response, 403, { error: "not-allowed", message: `${site} is asked at once, and only for: ${route.atOnce?.join(", ")}` });
  // An older client could not tell an answer that broke off from a whole one.
  if (request.httpVersion !== "1.1") return reply(response, 505, { error: "not-allowed", message: `${site} is asked at once over HTTP/1.1 only` });
  const now = underWay.get(machine) ?? 0;
  if (now >= UNDER_WAY) throw new Refused("too-much", `this machine has ${now} such requests under way`);
  underWay.set(machine, now + 1);
  try {
    // All of it first, for we take a request for a few seconds only, and the website may read it slowly.
    const body = await read(request, LARGEST);
    // It hung up already: nobody would hear the answer.
    if (request.socket.destroyed) return;
    let headers = web.headers;
    if (url.pathname === QUESTIONS && !route.outsideTools) {
      const leaves = leavesPastUs(body);
      if (leaves !== undefined) {
        console.error(`${machine} asked ${site} for what would leave past us: ${shown(leaves)}. It was refused`);
        return reply(response, 403, { error: "not-allowed", message: `${site} may only be asked for what stays between the two of you, and this has ${leaves}` });
      }
      // As we have read it, so that nobody reads it in another way.
      const { "content-encoding": _, ...others } = headers;
      headers = { ...others, "content-type": "application/json" };
    }
    // A retry that says so: the very request again, under the key it was born with, is answered from what we kept,
    // and does not leave twice. Without a key, or under another, it is a new ask, and leaves as ever.
    const key = request.headers["idempotency-key"];
    const fingerprint = typeof key === "string" && key !== "" ? `${web.method} ${url.pathname}${url.search} ${key} ${createHash("sha256").update(body).digest("hex")}` : undefined;
    const had = fingerprint === undefined ? undefined : answers.get(fingerprint);
    if (had !== undefined) return again(response, had);
    store.run({ do: "ask-at-once", machine, what: `${web.method} ${site}${url.pathname}` });
    crashPoint("after-asked-at-once");
    const answer = await passOn(url, site, web.method, { ...headers, ...credential(route) }, body, response, reply);
    if (fingerprint !== undefined && answer !== undefined) {
      answers.delete(fingerprint);
      answers.set(fingerprint, answer);
      if (answers.size > KEPT) answers.delete(answers.keys().next().value!);
    }
  } finally {
    const left = underWay.get(machine)! - 1;
    if (left) underWay.set(machine, left);
    else underWay.delete(machine);
  }
}

/** Serves an answer that we kept: the very request again, and not a second trip to the website. */
const again = (response: ServerResponse, answer: Answer): void => {
  response.writeHead(answer.status, { ...answer.head, connection: "close" });
  response.end(answer.body);
};

async function passOn(url: URL, site: string, method: string, headers: Record<string, string>, body: Buffer, response: ServerResponse, reply: Door["reply"]): Promise<Answer | undefined> {
  const sent = (url.protocol === "https:" ? https : http).request(url, { method, headers: { ...headers, "content-length": body.length }, agent: false });
  // The program gave up, or its machine is gone: nobody reads the rest, and a model's answer costs money.
  response.once("close", () => sent.destroy());
  sent.setTimeout(SILENCE_MS, () => sent.destroy(new Error(`${site} said nothing for ${SILENCE_MS / 60_000} minutes`)));
  try {
    const answer = await new Promise<IncomingMessage>((done, failed) => {
      sent.once("response", done).once("error", failed);
      // Node says nothing but "close" when the answer is one it does not take, such as 101.
      sent.once("close", () => failed(new Error("closed without an answer")));
      sent.end(body);
    });
    // An error of `sent` from here on is one of the answer too, and is told there.
    sent.on("error", () => {});
    const passed = Object.fromEntries(Object.entries(answer.headers).filter(([name]) => !NOT_PASSED_ON.has(name)));
    response.writeHead(answer.statusCode!, { ...passed, connection: "close" }).flushHeaders();
    // Broken off on that side, it breaks off on this one: half an answer must not look like a whole one.
    const kept: Buffer[] = [];
    let size = 0, whole = true;
    answer.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= KEEP_BYTES) kept.push(chunk);
      else whole = false;
    });
    await pipeline(answer, response);
    return whole ? { status: answer.statusCode!, head: passed, body: Buffer.concat(kept) } : undefined;
  } catch (error) {
    if (response.headersSent || response.destroyed) return void response.destroy();
    console.error(`${site} was asked at once and did not answer: ${(error as Error).message}`);
    reply(response, 502, { error: "no-answer", message: `${site} did not answer` });
  }
}
