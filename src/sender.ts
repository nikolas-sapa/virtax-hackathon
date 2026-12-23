// Sends approved effects to the outside, one at a time and in order.
import http from "node:http";
import https from "node:https";
import type { Effect } from "./ledger.ts";
import { nextToSend } from "./ledger.ts";
import type { Store } from "./store.ts";

export interface Route {
  /** For a website, only where it is: the path is what the program asked for. */
  readonly url: string;
  /** The receiver honours Idempotency-Key: the same key twice does the thing once. Only then do we ever try twice. */
  readonly idempotent?: boolean;
  /** Name of the environment variable that holds the bearer token. The agent's machine never has it. */
  readonly token?: string;
  /** The fixed answer the program is given at once, while its machine is saved as it waits: a guess. When the true
   *  answer differs, the machine is rewound to that moment and the program is told the truth instead. No model
   *  makes a guess; a route without one says "held", as before. */
  readonly guess?: string;
  /** Fields of the true answer that no guess can match, such as a time or a request number. The reviewer sees
   *  the list, and the comparison leaves them out. */
  readonly ignore?: readonly string[];
}
export type Routes = Readonly<Record<string, Route>>;
export type Outcome = { as: "sent" | "rejected" | "unknown"; answer: string };

/** For crash tests: `UNDO_CRASH_AT=before-send` ends the process, as a power cut would, when it gets there. */
export function crashPoint(name: string): void {
  if (process.env["UNDO_CRASH_AT"] === name) process.kill(process.pid, "SIGKILL");
}

/** Sends exactly this, with nothing added but what HTTP itself needs, and gives the status and the answer.
 *  `keep` cuts the answer short when it is set: 2,000 characters for a route without a guess, for the ledger
 *  is not a log of the world's answers. For a route that names a guess the answer is kept whole, for the
 *  comparison and the program need all of it. */
function post(url: URL, method: string, headers: Record<string, string>, body: Buffer, timeout: number, keep: number): Promise<{ status: number; text: string }> {
  return new Promise((done, failed) => {
    let answered = false;
    const sent = (url.protocol === "https:" ? https : http).request(url, { method, headers: { ...headers, "content-length": body.length }, agent: false, signal: AbortSignal.timeout(timeout) }, async (response) => {
      answered = true;
      try {
        let text = "";
        for await (const chunk of response.setEncoding("utf8")) if (text.length < keep) text += String(chunk);
        done({ status: response.statusCode!, text: text.slice(0, keep) });
      } catch (error) {
        failed(error);
      }
    });
    // Node says nothing but "close" when the answer is one it does not take, such as 101.
    sent.once("close", () => answered || failed(new Error("closed without an answer")));
    sent.once("error", failed).end(body);
  });
}

export async function deliver(route: Route, { id, web, body }: Effect, timeout = 10_000): Promise<Outcome> {
  const token = route.token ? process.env[route.token] : undefined;
  const keep = route.guess === undefined ? 2_000 : Number.POSITIVE_INFINITY;
  try {
    const { status, text } = await post(
      web ? new URL(new URL(route.url).origin + web.path) : new URL(route.url),
      web?.method ?? "POST",
      { ...(web?.headers ?? { "content-type": "application/json" }), "idempotency-key": id, ...(token ? { authorization: `Bearer ${token}` } : {}) },
      Buffer.from(body, web?.binary ? "base64" : "utf8"),
      timeout,
      keep,
    );
    const answer = `${status} ${text}`;
    if (status >= 200 && status < 300) return { as: "sent", answer };
    // The receiver understood and said no. Anything else, a timeout or a 5xx, may have happened: we cannot tell.
    const refused = status >= 400 && status < 500 && ![408, 409, 425, 429].includes(status);
    return { as: refused ? "rejected" : "unknown", answer };
  } catch (error) {
    return { as: "unknown", answer: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }
}

/** The true answer against the guess the program was given: the same in every field that matters, and nothing
 *  else. The fields the route lists as not mattering, such as a time or a request number, are left out of the
 *  comparison. A body that is not JSON has no fields, and is compared as it came. Only an effect that was
 *  served a guess has a verdict; when nobody can tell, such as after a timeout, a person decides. */
export function verdict(route: Route | undefined, effect: Effect, as: Outcome["as"], answer: string): "right" | "wrong" | undefined {
  if (effect.guess === undefined || as === "unknown") return undefined;
  const where = answer.indexOf(" ");
  const came = answer.slice(where + 1).trim();
  const gave = effect.guess.trim();
  const without = route?.ignore ?? [];
  if (without.length && came.startsWith("{") && gave.startsWith("{")) {
    try {
      const fields = (text: string): [string, unknown][] =>
        Object.entries(JSON.parse(text) as Record<string, unknown>).filter(([name]) => !without.includes(name)).sort(([a], [b]) => (a < b ? -1 : 1));
      return JSON.stringify(fields(came)) === JSON.stringify(fields(gave)) ? "right" : "wrong";
    } catch { /* not JSON after all: the whole text counts */ }
  }
  return came === gave ? "right" : "wrong";
}

export class Sender {
  readonly #store: Store;
  readonly #routes: Routes;
  #running: Promise<void> | undefined;

  constructor(store: Store, routes: Routes) {
    this.#store = store;
    this.#routes = routes;
  }

  /** Sends until nothing is left to send or something needs a person. Calls while it runs join the same run. */
  drain(): Promise<void> {
    this.#running ??= this.#drain().finally(() => (this.#running = undefined));
    return this.#running;
  }

  async #drain(): Promise<void> {
    const { ledger } = this.#store;
    for (const effect of ledger.effects.values()) await this.#retry(effect, 1);
    for (let effect = nextToSend(ledger); effect; effect = nextToSend(ledger)) {
      // Durable before the first byte leaves: after a crash we know that this one is in doubt.
      this.#store.run({ do: "send", effect: effect.id });
      await this.#attempt(effect, false);
      await this.#retry(effect, 3);
    }
  }

  async #attempt(effect: Effect, again: boolean): Promise<void> {
    const route = this.#routes[effect.route];
    crashPoint("before-send");
    let outcome: Outcome = route ? await deliver(route, effect) : { as: "rejected", answer: "there is no such route any more" };
    // A refusal now says nothing of the attempt before, which may have gone through.
    if (again && outcome.as === "rejected") outcome = { as: "unknown", answer: `an earlier attempt is in doubt, a later one was refused: ${outcome.answer}` };
    crashPoint("after-send");
    const said = verdict(route, effect, outcome.as, outcome.answer);
    this.#store.run({ do: "settle", effect: effect.id, ...outcome, ...(said === undefined ? {} : { verdict: said }) });
  }

  async #retry(effect: Effect, times: number): Promise<void> {
    const undone = (): boolean => this.#store.ledger.segments.get(effect.segment)?.state === "void";
    for (; times > 0 && effect.state === "unknown" && !undone() && this.#routes[effect.route]?.idempotent; times--) {
      this.#store.run({ do: "retry", effect: effect.id });
      await this.#attempt(effect, true);
    }
  }
}
