// Sends approved effects to the outside, one at a time and in order.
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
}
export type Routes = Readonly<Record<string, Route>>;
export type Outcome = { as: "sent" | "rejected" | "unknown"; answer: string };

/** For crash tests: `UNDO_CRASH_AT=before-send` ends the process, as a power cut would, when it gets there. */
export function crashPoint(name: string): void {
  if (process.env["UNDO_CRASH_AT"] === name) process.kill(process.pid, "SIGKILL");
}

export async function deliver(route: Route, effect: Effect, timeout = 10_000): Promise<Outcome> {
  const token = route.token ? process.env[route.token] : undefined;
  const { web, body } = effect;
  try {
    const response = await fetch(web ? new URL(route.url).origin + web.path : route.url, {
      method: web?.method ?? "POST",
      headers: { ...(web?.headers ?? { "content-type": "application/json" }), "idempotency-key": effect.id, ...(token ? { authorization: `Bearer ${token}` } : {}) },
      // Bytes, for text too: from text, fetch would make up a content type that the program did not give.
      body: web && body === "" ? null : Buffer.from(body, web?.binary ? "base64" : "utf8"),
      redirect: "manual",
      signal: AbortSignal.timeout(timeout),
    });
    const answer = `${response.status} ${(await response.text()).slice(0, 2000)}`;
    if (response.ok) return { as: "sent", answer };
    // The receiver understood and said no. Anything else, a timeout or a 5xx, may have happened: we cannot tell.
    const refused = response.status >= 400 && response.status < 500 && ![408, 409, 425, 429].includes(response.status);
    return { as: refused ? "rejected" : "unknown", answer };
  } catch (error) {
    return { as: "unknown", answer: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }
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
    this.#store.run({ do: "settle", effect: effect.id, ...outcome });
  }

  async #retry(effect: Effect, times: number): Promise<void> {
    const undone = (): boolean => this.#store.ledger.segments.get(effect.segment)?.state === "void";
    for (; times > 0 && effect.state === "unknown" && !undone() && this.#routes[effect.route]?.idempotent; times--) {
      this.#store.run({ do: "retry", effect: effect.id });
      await this.#attempt(effect, true);
    }
  }
}
