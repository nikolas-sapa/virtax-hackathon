// What the machines of one group say to each other (docs/19-a-belief-that-spread.md).
//
// A program calls another machine by its name, such as https://warehouse.internal, and knows nothing of us. The relay in
// its machine tells us, and we write it down. The relay in the other machine asks us for what is there for it, calls
// the program there, and brings back what that said. The first relay asks us the same question, and so hears the answer.
// One such question of each machine stays open, and no more: with a connection for each call that waits, there would be none left
// for what the others ask, and a machine that is asked back before it has its answer would never get it. We write each step down before anyone hears of it, and the ledger
// says who may be given what: what brings a new guess only when the receiver was saved.
//
// Nothing here is ever sent out, so nobody has to approve it. And nobody who waits here holds up a save: a reply that
// brings a new guess waits for the save, so if the save waited for the reply, neither would ever come (src/lines.ts).
import type { IncomingMessage, ServerResponse } from "node:http";
import { isUtf8 } from "node:buffer";
import { type Command, type Event, type Ledger, Refused, heardOn, path, toGive, unanswerable } from "./ledger.ts";
import { type Lines, hungUp } from "./lines.ts";
import { webOf } from "./gateway.ts";
import type { Store } from "./store.ts";

/** Each machine's name, and the port on which its program listens. */
export type Group = Readonly<Record<string, number>>;
/** The name under which relays ask for what is there for their machine. */
export const HUB = "undo.internal";

/** What a relay asks with. `poll`: the number of this question, each higher than the one before. */
interface Asked { readonly poll: number; readonly has: readonly string[]; readonly waits: readonly string[] }
const isAsked = (asked: Partial<Record<keyof Asked, unknown>>): asked is Asked =>
  Number.isSafeInteger(asked.poll) && [asked.has, asked.waits].every((list) => Array.isArray(list) && list.every((each) => typeof each === "string"));

/** Whether this is an answer that a relay can give to a program as it is. Another machine wrote it, and whoever is root there can
 *  write anything: a line break in a header would begin another header, or another answer. */
function isReply(said: unknown): boolean {
  const { status, headers, body, binary } = (said ?? {}) as { status?: unknown; headers?: unknown; body?: unknown; binary?: unknown };
  return Number.isInteger(status) && Number(status) >= 200 && Number(status) <= 599
    && Array.isArray(headers) && headers.every((pair) => Array.isArray(pair) && pair.length === 2 && typeof pair[0] === "string" && typeof pair[1] === "string"
      && /^[!#$%&'*+.^_`|~\w-]+$/.test(pair[0]) && /^[\t\x20-\x7e\x80-\xff]*$/.test(pair[1]))
    && typeof body === "string" && typeof binary === "boolean"
    && (binary ? Buffer.from(body, "base64").toString("base64") === body : body.isWellFormed());
}

/** How long a relay's question stays open before it asks again, a save is waited for, and a finished connection is kept. */
const MS = { wait: 20_000, gate: 90_000, close: 10_000 };
/** A reply is JSON, with its headers, and what is not text in it is in base64. The relay sends no more either. */
const LARGEST_REPLY = 2 ** 20;
/** How much a relay is given at once. */
const LARGEST_ANSWER = 4 * 2 ** 20;

interface Tools {
  readonly read: (request: IncomingMessage, largest?: number) => Promise<Buffer>;
  readonly reply: (response: ServerResponse, status: number, body: unknown, more?: Readonly<Record<string, string>>) => void;
  readonly crashPoint: (name: string) => void;
}

export function groupDoor(store: Store, group: Group, lines: Lines, { read, reply, crashPoint }: Tools) {
  const { ledger } = store;
  /** By machine, its relay's last question that did not name every call that waits. In memory only: when we end, so does the
   *  question, and the next one names them. */
  const lacking = new Map<string, number>();
  const isOpen = (machine: string): boolean => ledger.open.has(machine);
  const free = (machine: string): boolean => isOpen(machine) && !ledger.gated.has(machine);

  /** Runs what a relay asks for once its machine is not being saved. Nothing of it is written down meanwhile. */
  const whenFree = async (machine: string, request: IncomingMessage, command: Command): Promise<Event | undefined> => {
    await lines.until(() => hungUp(request.socket) || !isOpen(machine) || free(machine), MS.gate);
    if (!isOpen(machine)) throw new Refused("unknown-machine", "this machine has no open history");
    return store.run(command);
  };
  /** A program calls another machine. We only write it down: the answer comes with what the relay asks for below. */
  const says = async (to: string, machine: string, body: Buffer, request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const { "x-undo-key": key, "x-undo-method": method, "x-undo-poll": poll } = request.headers;
    if (typeof key !== "string" || key === "" || typeof method !== "string" || !/^[A-Z]{1,20}$/.test(method) || !/^\d{1,15}$/.test(String(poll))) return reply(response, 400, { error: "no-key" });
    const binary = !isUtf8(body);
    try {
      await whenFree(machine, request, { do: "post", machine, key, to, body: body.toString(binary ? "base64" : "utf8"), web: { ...webOf(request, binary, true), method } });
    } catch (error) {
      // The group knows this name, and its machine was not started yet: the relay asks again.
      if (error instanceof Refused && error.code === "not-found") return reply(response, 503, { error: error.code, message: error.message });
      throw error;
    }
    crashPoint("after-posted");
    lacking.set(machine, Math.max(Number(poll), lacking.get(machine) ?? 0));
    lines.changed();
    reply(response, 202, {});
  };

  /** A relay asks what is there for its machine, and says which messages it works on, and which of its own calls wait for an
   *  answer, by their keys. It is given again what it should have and does not: a save can fall between our writing that
   *  down and its having it. */
  const listens = async (machine: string, { poll, has, waits }: Asked, request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const [working, waiting] = [new Set(has), new Set(waits)];
    const wanted = (what: string): boolean => {
      const answers = ledger.replies.get(what);
      return answers ? waiting.has(ledger.messages.get(answers.message)!.key) : !working.has(what);
    };
    /** What it was given and does not have. A message that has its reply is done with. */
    const missing = (): string[] => {
      const lacks = heardOn(ledger, machine).filter(wanted);
      if (!lacks.length) return lacks;
      const on = new Set(path(ledger, ledger.open.get(machine)!).map(({ id }) => id));
      const done = new Set([...ledger.replies.values()].filter(({ segment }) => on.has(segment)).map(({ message }) => message));
      return lacks.filter((what) => !done.has(what));
    };
    /** By key, its calls to a machine that was removed since. Said anew at each question: nothing of it is written down, for it
     *  follows from the ledger, also after this machine was put back. */
    const mute = (): { key: string; name: string }[] =>
      waiting.size ? unanswerable(ledger, machine).filter(({ key }) => waiting.has(key)).map(({ key, to }) => ({ key, name: ledger.segments.get(to)!.name! })) : [];
    const now = (): string[] => (free(machine) ? toGive(ledger, machine).now.filter(wanted) : []);
    // Meanwhile a program may have called that this question does not name. Then the relay asks again, and names it.
    const old = (): boolean => (lacking.get(machine) ?? 0) >= poll;
    await lines.until(() => hungUp(request.socket) || !isOpen(machine) || old() || missing().length > 0 || now().length > 0 || mute().length > 0, MS.wait);
    if (hungUp(request.socket)) return;
    if (!isOpen(machine)) throw new Refused("unknown-machine", "this machine has no open history");
    for (const what of now()) store.run({ do: "give", machine, what });
    crashPoint("after-given");
    const messages: object[] = [];
    const replies: object[] = mute().map(({ key, name }) => ({
      key, status: 502, headers: [["Content-Type", "application/json"]], binary: false,
      body: JSON.stringify({ error: "gone", message: `${name} was removed: outcome unknown, check before retrying` }),
    }));
    let size = 0;
    for (const what of missing()) {
      const answer = ledger.replies.get(what);
      if (answer) {
        replies.push({ ...(JSON.parse(answer.answer) as object), key: ledger.messages.get(answer.message)!.key });
        size += answer.answer.length;
      } else {
        const { to, body, web } = ledger.messages.get(what)!;
        const name = ledger.segments.get(to)!.name!;
        messages.push({ id: what, name, port: group[name], method: web!.method, path: web!.path, headers: web!.headers, body, binary: web!.binary === true });
        size += body.length;
      }
      // The rest comes with the next question.
      if (size > LARGEST_ANSWER) break;
    }
    reply(response, 200, { messages, replies });
  };

  return async (site: string, whoIs: () => Promise<string | undefined>, request: IncomingMessage, response: ServerResponse): Promise<void> => {
    // The relay takes this header out of all that it passes on, so a program cannot ask this through it.
    if (site === HUB && request.headers["x-undo-relay"] !== "1") return reply(response, 403, { error: "not-allowed", message: "only the relay itself asks this" });
    const body = await read(request, site === HUB ? LARGEST_REPLY : undefined);
    const machine = await whoIs();
    if (machine === undefined || !isOpen(machine)) throw new Refused("unknown-machine", "this machine has no open history");
    lines.follow(request.socket, MS.close);
    if (site !== HUB) return says(site, machine, body, request, response);

    if (request.method === "POST" && request.url === "/messages") {
      const asked = JSON.parse(body.toString("utf8")) as Partial<Record<keyof Asked, unknown>>;
      if (!isAsked(asked)) throw new SyntaxError("not what a relay asks");
      return listens(machine, asked, request, response);
    }
    const message = /^\/replies\/(\w+)$/.exec(request.url ?? "")?.[1];
    if (request.method !== "POST" || message === undefined) return reply(response, 404, { error: "not-found" });
    const answer = body.toString("utf8");
    if (!isReply(JSON.parse(answer))) throw new SyntaxError("not a reply");
    await whenFree(machine, request, { do: "reply", machine, message, answer });
    crashPoint("after-replied");
    reply(response, 200, {});
  };
}
