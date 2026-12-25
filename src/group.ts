// What the machines of one group say to each other (docs/19-a-belief-that-spread.md).
//
// A program calls another machine by its name, such as https://warehouse.internal, and knows nothing of us. The relay in
// its machine asks us, and waits for the answer. The relay in the other machine asks us for what is there for it, calls
// the program there, and brings back what that said. We write each step down before anyone hears of it, and the ledger
// says who may be given what: what brings a new guess only when the receiver was saved.
//
// Nothing here is ever sent out, so nobody has to approve it. And nobody who waits here holds up a save: a reply that
// brings a new guess waits for the save, so if the save waited for the reply, neither would ever come (src/lines.ts).
import type { IncomingMessage, ServerResponse } from "node:http";
import { isUtf8 } from "node:buffer";
import { type Command, type Event, type Ledger, Refused, heardOn, path, toGive } from "./ledger.ts";
import { type Lines, hungUp } from "./lines.ts";
import { webOf } from "./gateway.ts";
import type { Store } from "./store.ts";

/** Each machine's name, and the port on which its program listens. */
export type Group = Readonly<Record<string, number>>;
/** The name under which relays ask for what is there for their machine. */
export const HUB = "undo.internal";

/** How long a relay's question stays open before it asks again, a save is waited for, and a finished connection is kept. */
const MS = { wait: 20_000, gate: 90_000, close: 10_000 };
/** A reply is JSON, and what is not text in it is in base64: this is what 256 KiB can become. */
const LARGEST_REPLY = 2 ** 20;

interface Tools {
  readonly read: (request: IncomingMessage, largest?: number) => Promise<Buffer>;
  readonly reply: (response: ServerResponse, status: number, body: unknown, more?: Readonly<Record<string, string>>) => void;
  readonly crashPoint: (name: string) => void;
}

/** The reply to `message` on the history that `machine` is on, if there is one. */
const answered = (ledger: Ledger, machine: string, message: string): boolean => {
  const on = new Set(path(ledger, ledger.open.get(machine)!).map(({ id }) => id));
  return [...ledger.replies.values()].some((each) => each.message === message && on.has(each.segment));
};

export function groupDoor(store: Store, group: Group, lines: Lines, { read, reply, crashPoint }: Tools) {
  const { ledger } = store;
  const isOpen = (machine: string): boolean => ledger.open.has(machine);
  const free = (machine: string): boolean => isOpen(machine) && !ledger.gated.has(machine);

  /** Runs what a relay asks for once its machine is not being saved. Nothing of it is written down meanwhile. */
  const whenFree = async (machine: string, request: IncomingMessage, command: Command): Promise<Event | undefined> => {
    await lines.until(() => hungUp(request.socket) || !isOpen(machine) || free(machine), MS.gate);
    if (!isOpen(machine)) throw new Refused("unknown-machine", "this machine has no open history");
    return store.run(command);
  };
  /** Gives `machine` what is there for it now, of what `wanted` picks. The rest comes with its next save. */
  const give = (machine: string, wanted: (what: string) => boolean): void => {
    if (!free(machine)) return;
    for (const what of toGive(ledger, machine).now.filter(wanted)) store.run({ do: "give", machine, what });
  };

  /** A program calls another machine, and its relay waits here for the answer. */
  const says = async (to: string, machine: string, body: Buffer, request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const key = request.headers["x-undo-key"];
    const method = request.headers["x-undo-method"];
    if (typeof key !== "string" || key === "" || typeof method !== "string") return reply(response, 400, { error: "no-key" });
    const binary = !isUtf8(body);
    try {
      await whenFree(machine, request, { do: "post", machine, key, to, body: body.toString(binary ? "base64" : "utf8"), web: { ...webOf(request, binary, true), method } });
    } catch (error) {
      // The group knows this name, and its machine was not started yet: the relay asks again.
      if (error instanceof Refused && error.code === "not-found") return reply(response, 503, { error: error.code, message: error.message });
      throw error;
    }
    crashPoint("after-posted");

    const message = (): string | undefined => {
      const on = isOpen(machine) ? new Set(path(ledger, ledger.open.get(machine)!).map(({ id }) => id)) : new Set();
      return [...ledger.messages.values()].find((each) => each.key === key && on.has(each.segment))?.id;
    };
    const toUs = (what: string): boolean => ledger.replies.get(what)?.message === message();
    const heard = (): string | undefined => heardOn(ledger, machine).find(toUs);
    await lines.until(() => hungUp(request.socket) || message() === undefined || heard() !== undefined || (free(machine) && toGive(ledger, machine).now.some(toUs)), MS.wait);
    if (hungUp(request.socket)) return;
    if (message() === undefined) return reply(response, 503, { error: "gate-closed", message: "the machine's history moved while this was asked; ask again" });
    give(machine, toUs);
    crashPoint("after-reply-given");
    const what = heard();
    // No answer yet: the relay asks again, with the same key.
    if (what === undefined) return reply(response, 202, { message: "the other machine has not answered yet" }, { "x-undo": "held" });
    reply(response, 200, JSON.parse(ledger.replies.get(what)!.answer), { "x-undo": "reply" });
  };

  /** A relay asks what is there for its machine, and says which messages it is working on. It is given again what it
   *  should have and does not: a save can fall between our writing that down and its having it. */
  const listens = async (machine: string, has: ReadonlySet<string>, request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const isNew = (what: string): boolean => ledger.messages.has(what) && !has.has(what);
    const missing = (): string[] => heardOn(ledger, machine).filter((what) => isNew(what) && !answered(ledger, machine, what));
    await lines.until(() => hungUp(request.socket) || !isOpen(machine) || missing().length > 0 || (free(machine) && toGive(ledger, machine).now.some(isNew)), MS.wait);
    if (hungUp(request.socket)) return;
    if (!isOpen(machine)) throw new Refused("unknown-machine", "this machine has no open history");
    give(machine, isNew);
    crashPoint("after-message-given");
    reply(response, 200, {
      messages: missing().map((id) => {
        const { to, body, web } = ledger.messages.get(id)!;
        const name = ledger.segments.get(to)!.name!;
        return { id, name, port: group[name], method: web!.method, path: web!.path, headers: web!.headers, body, binary: web!.binary === true };
      }),
    });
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
      const { has } = JSON.parse(body.toString("utf8")) as { has?: unknown };
      if (!Array.isArray(has)) throw new SyntaxError("no list of what it has");
      return listens(machine, new Set(has.map(String)), request, response);
    }
    const message = /^\/replies\/(\w+)$/.exec(request.url ?? "")?.[1];
    if (request.method !== "POST" || message === undefined) return reply(response, 404, { error: "not-found" });
    const answer = body.toString("utf8");
    const { status, headers, body: text } = JSON.parse(answer) as { status?: unknown; headers?: unknown; body?: unknown };
    if (!Number.isInteger(status) || !Array.isArray(headers) || typeof text !== "string") throw new SyntaxError("not a reply");
    await whenFree(machine, request, { do: "reply", machine, message, answer });
    crashPoint("after-replied");
    reply(response, 200, {});
  };
}
