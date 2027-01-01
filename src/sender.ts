// Sends approved effects to the outside, one at a time and in order.
import http from "node:http";
import https from "node:https";
import { isDeepStrictEqual } from "node:util";
import { type Effect, bornAs, canStandIn, forTheWorld, inBody, nextToSend } from "./ledger.ts";
import type { Store } from "./store.ts";

export interface Route {
  /** For a website, only where it is: the path is what the program asked for. */
  readonly url: string;
  /** The receiver honours Idempotency-Key: the same key twice does the thing once. Only then do we ever try twice. */
  readonly idempotent?: boolean;
  /** Name of the environment variable that holds the bearer token. The agent's machine never has it. */
  readonly token?: string;
  /** The header that carries the token. Left out, it is `authorization`, as a bearer token. */
  readonly header?: string;
  /** The fixed answer the program is given at once, while its machine is saved as it waits: a guess. When the true
   *  answer differs, the machine is rewound to that moment and the program is told the truth instead. No model
   *  makes a guess; a route without one says "held", as before. */
  readonly guess?: string;
  /** Other successful statuses explicitly equivalent to the guessed HTTP 200. */
  readonly equivalentStatuses?: readonly number[];
  /** Fields of the true answer that no guess can match, such as a time or a request number. The reviewer sees
   *  the list, and the comparison leaves them out. */
  readonly ignore?: readonly string[];
  /** For a website whose answer can be neither held nor guessed, such as an AI model: exactly these requests, such as
   *  "POST /v1/ask", go out at once and get their true answer. A hole in "nothing leaves", so only whoever sets up the
   *  gateway can make it, and whatever else is asked of that website is refused. */
  readonly atOnce?: readonly string[];
  /** Lets an agent ask its model's company to act for it, such as to open a page. Nobody says yes to that, and no undo takes
   *  it back. Left out, a question to `POST /v1/messages` that does is refused: see src/outside-tools.ts. */
  readonly outsideTools?: boolean;
  /** How long a request to this site may sit held for a person's commit before its grant expires, in seconds.
   *  Left out, six hours: the commit that would release an older one is refused, and says so. */
  readonly ttl?: number;
  /** How often the same request under its key may be asked again — an answer lost, a machine put back — before
   *  the grant is spent. Left out, three. Without a key there is no count: each ask is its own. */
  readonly uses?: number;
}
export type Routes = Readonly<Record<string, Route>>;
/** The header with the route's token, which the agent's machine never has. */
export const credential = ({ token, header }: Route): Record<string, string> => {
  const value = token ? process.env[token] : undefined;
  return !value ? {} : header ? { [header.toLowerCase()]: value } : { authorization: `Bearer ${value}` };
};
export type Outcome = { as: "sent" | "rejected" | "unknown"; answer: string };

/** The places for made-up ids in a guess: the path of every string value that is `"@id"`. A guess that is not JSON
 *  holds no places. */
export const idPlaces = (guess: string): string[][] => {
  const places: string[][] = [];
  const walk = (value: unknown, path: string[]): void => {
    if (value === "@id") return void places.push(path);
    if (value && typeof value === "object") for (const [name, inside] of Object.entries(value)) walk(inside, [...path, name]);
  };
  try {
    walk(JSON.parse(guess) as unknown, []);
  } catch { /* not JSON: no places */ }
  return places;
};

/** The value at a path in JSON, when it is a string. */
const at = (json: unknown, path: string[]): string | undefined => {
  let here: unknown = json;
  for (const step of path) {
    if (!here || typeof here !== "object" || !(step in (here as Record<string, unknown>))) return undefined;
    here = (here as Record<string, unknown>)[step];
  }
  return typeof here === "string" ? here : undefined;
};

/** The guess with the made-up ids filled in: what the program was given. */
export const filled = (guess: string, effect: Effect): string => {
  const made = effect.made ?? [];
  let at = 0;
  const walk = (value: unknown): unknown =>
    value === "@id" ? made[at++] ?? "@id" : Array.isArray(value) ? value.map(walk) : value && typeof value === "object"
      ? Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([name, inside]) => [name, walk(inside)]))
      : value;
  try {
    return JSON.stringify(walk(JSON.parse(guess) as unknown));
  } catch { /* not JSON: nothing to fill */ }
  return guess;
};

/** The true ids in the true answer, in the same places as the made-up ones. None, when one is missing or cannot stand
 *  in for ours: then the guess was wrong, and the program is told the true answer as it is. */
export const trueIds = (guess: string, answer: string): string[] => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(answer) as unknown;
  } catch { /* not JSON: no ids in it */ }
  const ids = parsed === undefined ? [] : idPlaces(guess).map((path) => at(parsed, path));
  return ids.every((id): id is string => id !== undefined && canStandIn(id)) ? ids : [];
};

/** The true answer as the machine sees it: every true id mapped back to the made-up one it stands for, wherever it
 *  appears — an answer often names the id inside a longer string — longest first, so an id that is part of a longer
 *  one is not missed. What replaces them can only be what the gateway itself made up. */
const asTheMachineSees = (answer: string, made: readonly string[], truth: readonly string[]): string => {
  const both = made.flatMap((id, at) => (truth[at] ? [{ id, trueId: truth[at]! }] : []));
  const longestFirst = [...both].sort((one, other) => other.trueId.length - one.trueId.length);
  let out = answer;
  for (const { id, trueId } of longestFirst) out = out.split(trueId).join(id);
  return out;
};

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

export async function deliver(route: Route, { id, web, body, guess }: Effect, timeout = 10_000): Promise<Outcome> {
  const keep = guess === undefined ? 2_000 : Number.POSITIVE_INFINITY;
  try {
    const { status, text } = await post(
      web ? new URL(new URL(route.url).origin + web.path) : new URL(route.url),
      web?.method ?? "POST",
      { ...(web?.headers ?? { "content-type": "application/json" }), "idempotency-key": id, ...credential(route) },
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

/** What the gateway gives the program of an answer asked at once: the status and the kind of the answer as they
 *  come, so that an answer in pieces reaches the program in pieces, as `text/event-stream` must. */
export interface Piecewise {
  /** Called once, when the site's own answer starts. */
  head(status: number, type: string | undefined): void;
  /** Each piece, as it comes. */
  piece(piece: string): void;
}

/** Asks a site that a person named to be asked at once, and gives each piece of the answer to `on` as it comes.
 *  The pieces are put together here for the ledger, which keeps the first 2,000 characters, as `deliver` does:
 *  the ledger is not a log of the world's answers. The token is the route's own, which only the gateway has —
 *  what the program brought of its own was left out by the gateway, and never reaches the site. */
export async function askAtOnce(route: Route, { id, web, body }: Effect, on: Piecewise, timeout = 300_000): Promise<Outcome> {
  const token = route.token ? process.env[route.token] : undefined;
  const keep = 2_000;
  try {
    return await new Promise<Outcome>((done, failed) => {
      let answered = false;
      const url = web ? new URL(new URL(route.url).origin + web.path) : new URL(route.url);
      const sent = (url.protocol === "https:" ? https : http).request(
        url,
        {
          method: web?.method ?? "POST",
          headers: { ...(web?.headers ?? { "content-type": "application/json" }), "idempotency-key": id, ...(token ? { authorization: `Bearer ${token}` } : {}) },
          agent: false,
          signal: AbortSignal.timeout(timeout),
        },
        (came) => {
          answered = true;
          on.head(came.statusCode!, came.headers["content-type"]);
          came.setEncoding("utf8");
          let text = "";
          came.on("data", (piece: string) => {
            on.piece(piece);
            if (text.length < keep) text += piece;
          });
          came.once("end", () => done(classify(came.statusCode!, `${came.statusCode!} ${text.slice(0, keep)}`)));
          came.once("error", failed);
        },
      );
      // Node says nothing but "close" when the answer is one it does not take, such as 101.
      sent.once("close", () => answered || failed(new Error("closed without an answer")));
      sent.once("error", failed).end(Buffer.from(body, web?.binary ? "base64" : "utf8"));
    });
  } catch (error) {
    return { as: "unknown", answer: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }
}

/** What came of one attempt, as `deliver` says it: the receiver understood and said yes or no; anything else,
 *  a timeout or a 5xx, may have happened. */
const classify = (status: number, answer: string): Outcome =>
  status >= 200 && status < 300
    ? { as: "sent", answer }
    : { as: status >= 400 && status < 500 && ![408, 409, 425, 429].includes(status) ? "rejected" : "unknown", answer };

export const matchesStatus = (effect: Effect, status: string): boolean =>
  status === "200" || (/^2[0-9]{2}$/.test(status) && effect.equivalentStatuses?.includes(Number(status)) === true);

/** The true answer against the guess the program was given: the same in every field that matters, and nothing
 *  else. The fields the route lists as not mattering, such as a time or a request number, are left out of the
 *  comparison, and so are the places for made-up ids: the true answer is compared as the machine sees it, with
 *  every true id mapped back to the made-up one, against the guess with its made-up ids filled in. A body that is
 *  not JSON has no fields, and is compared as it came. Only an effect that was served a guess has a verdict; when
 *  nobody can tell, such as after a timeout, a person decides. */
export function verdict(route: Route | undefined, effect: Effect, as: Outcome["as"], answer: string): "right" | "wrong" | undefined {
  if (effect.guess === undefined || as === "unknown") return undefined;
  // The program was told that it went through, so a refusal is never what was guessed, whatever it says.
  if (as === "rejected") return "wrong";
  const where = answer.indexOf(" ");
  const status = answer.slice(0, where);
  if (!matchesStatus(effect, status)) return "wrong";
  const body = answer.slice(where + 1).trim();
  const came = asTheMachineSees(body, effect.made ?? [], trueIds(effect.guess, body));
  const gave = filled(effect.guess, effect);
  const fields = (text: string): unknown => {
    const json = JSON.parse(text) as unknown;
    if (!json || typeof json !== "object" || Array.isArray(json)) return json;
    return Object.fromEntries(Object.entries(json).filter(([name]) => !(effect.ignored ?? route?.ignore)?.includes(name)));
  };
  try {
    // Spaces and the order of the fields mean nothing in JSON.
    return isDeepStrictEqual(fields(came), fields(gave)) ? "right" : "wrong";
  } catch { /* not JSON: the whole text counts */ }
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
    // Promise 1: what is sent is what was reviewed, except that each listed made-up id is replaced by the true one.
    // Nothing else may change. A hashed, shortened or encoded id is not found, for only ids the gateway itself made
    // up and wrote down are replaced. The made-up id may sit in the body, in the website's path or query, or in a
    // header of the program's own; all of it goes out with the true ids in their place.
    const world = (text: string): string => forTheWorld(this.#store.ledger, text);
    const out: Effect = {
      ...effect,
      // A replay is the same request to the world: what goes out carries the key the request was born with, the
      // root of the repeat chain, the same on every try, so a receiver that dedupes by key catches it as we do.
      id: bornAs(this.#store.ledger, effect.id),
      body: inBody(effect, world),
      ...(effect.web
        ? {
            web: {
              ...effect.web,
              path: world(effect.web.path),
              headers: Object.fromEntries(Object.entries(effect.web.headers).map(([name, value]) => [name, world(value)])),
            },
          }
        : {}),
    };
    let outcome: Outcome = route ? await deliver(route, out) : { as: "rejected", answer: '502 {"error":"there is no such route any more"}' };
    // A refusal now says nothing of the attempt before, which may have gone through.
    if (again && outcome.as === "rejected") outcome = { as: "unknown", answer: `an earlier attempt is in doubt, a later one was refused: ${outcome.answer}` };
    crashPoint("after-send");
    const said = verdict(route, effect, outcome.as, outcome.answer);
    // The true ids, in the same places as the made-up ones, written in the same durable step as the settle.
    const body = outcome.answer.slice(outcome.answer.indexOf(" ") + 1);
    const truth = effect.made && outcome.as === "sent" ? trueIds(effect.guess ?? "", body) : undefined;
    this.#store.run({
      do: "settle", effect: effect.id, ...outcome,
      ...(said === undefined ? {} : { verdict: said }),
      ...(truth && effect.made && truth.length === effect.made.length ? { truth } : {}),
    });
  }

  async #retry(effect: Effect, times: number): Promise<void> {
    const undone = (): boolean => this.#store.ledger.segments.get(effect.segment)?.state === "void";
    for (; times > 0 && effect.state === "unknown" && !undone() && this.#routes[effect.route]?.idempotent; times--) {
      this.#store.run({ do: "retry", effect: effect.id });
      await this.#attempt(effect, true);
    }
  }
}
