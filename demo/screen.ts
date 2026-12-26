// The screen for the video: the copies of a machine, what each would send, and what the payment company has written
// down. It reads the gateway's ledger and that log, shows them, and can change neither.
//
//   sudo node demo/screen.ts .results/paid.jsonl [PORT]     then open http://127.0.0.1:8090
import { existsSync, readFileSync } from "node:fs";
import { type RequestListener, createServer } from "node:http";
import { GUESS } from "../src/controller.ts";
import { type Effect, type Segment, effectsOn, empty, path } from "../src/ledger.ts";
import { operator } from "../src/operator.ts";

export interface Copy {
  machine: string;
  /** Of the first checkpoint that a person took of it. Empty while it has none of its own. */
  label: string;
  fate: "waiting" | "kept" | "given up";
  /** How often it was put back, each time as another machine that goes on in its place. */
  rewinds: number;
  /** `before`: asked for before the copy was made, so that every copy has it. */
  effects: { id: string; state: Effect["state"]; what: string; body: string; before: boolean }[];
}
export interface View { checkpoint: string; label: string; copies: Copy[] }

/** The copies made of the newest machine that was started, at its latest checkpoint that has any. The ledger keeps
 *  every earlier run too: those are not shown, so that a new run begins with an empty screen. */
export function view(segments: readonly Segment[], effects: readonly Effect[]): View | null {
  const ledger = empty();
  for (const segment of segments) ledger.segments.set(segment.id, segment);
  for (const effect of effects) ledger.effects.set(effect.id, effect);
  const copiesOf = (from: Segment): Segment[] => segments.filter(({ parent, machine, insteadOf }) => parent === from.id && machine !== from.machine && insteadOf === undefined);
  const start = segments.findLast(({ parent }) => parent === null);
  const from = segments.findLast((segment) => path(ledger, segment.id)[0] === start && copiesOf(segment).length > 0);
  if (!from) return null;
  const copies = copiesOf(from).map(({ id, machine }): Copy => {
    // The machine itself, and those that were put back in its place.
    const machines = new Set([machine]);
    const own = segments.filter((segment) => {
      if (segment.insteadOf !== undefined && machines.has(segment.insteadOf)) machines.add(segment.machine);
      return machines.has(segment.machine) && path(ledger, segment.id).some((above) => above.id === id);
    });
    const tip = own.at(-1)!;
    const fate = own.some(({ committed }) => committed) ? "kept" : tip.state === "void" ? "given up" : "waiting";
    const mine = new Set(own.map((segment) => segment.id));
    return {
      machine,
      label: own.find(({ label }) => label !== undefined && label !== GUESS)?.label ?? "",
      fate,
      rewinds: machines.size - 1,
      effects: effectsOn(ledger, tip.id)
        // What came before the copies went out with the one that was kept, and is not a given-up copy's any more. And
        // of a copy that waits, a commit would send only what is held.
        .filter((effect) => (fate === "given up" ? mine.has(effect.segment) : fate === "kept" || effect.state === "held"))
        .map((effect) => ({ id: effect.id, state: effect.state, what: effect.web?.path.split("/").at(-1) ?? "", body: effect.body, before: !mine.has(effect.segment) })),
    };
  });
  return { checkpoint: from.id, label: from.label ?? "", copies };
}

export interface Books { segments: Segment[]; effects: Effect[] }
export const linesOf = (file: string): string[] | null => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : null);

/** Serves a page, and at /state what `state` makes of the ledger as it was when the gateway last answered. */
export function served<Read>(page: URL, ledger: () => Promise<Read>, state: (books: Read | null) => object): RequestListener {
  const html = readFileSync(page);
  let books: Read | null = null, at = "";
  return async (request, response) => {
    // Another website whose name leads here must not read what customers owe.
    const named = /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(request.headers.host ?? "");
    if (!named || request.method !== "GET") return void response.writeHead(403).end();
    if (request.url === "/") {
      response.setHeader("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'");
      return void response.setHeader("content-type", "text/html; charset=utf-8").end(html);
    }
    if (request.url !== "/state") return void response.writeHead(404).end();
    let trouble = "";
    try {
      books = await ledger();
      at = new Date().toISOString();
    } catch (error) {
      // The demo kills the gateway. The logs go on without it, and the page says that the rest is old.
      trouble = (error as Error).message;
    }
    response.setHeader("content-type", "application/json").setHeader("cache-control", "no-store").end(JSON.stringify({ ...state(books), at, trouble }));
  };
}

export const screen = (ledger: () => Promise<Books>, log: string): RequestListener =>
  served(new URL("screen.html", import.meta.url), ledger, (books) => ({ view: books && view(books.segments, books.effects), paid: linesOf(log), declined: linesOf(`${log}.declined`) ?? [] }));

export const SOCKET = process.env["UNDO_SOCKET"] ?? "/var/lib/virtax/services/host/undo/operator.sock";

if (import.meta.main) {
  const [log, port = "8090"] = process.argv.slice(2);
  if (!log) {
    console.error("sudo node demo/screen.ts LOG [PORT]");
    process.exit(2);
  }
  const gateway = operator(SOCKET);
  createServer(screen(() => gateway.ledger(), log)).listen(Number(port), "127.0.0.1", () => console.log(`http://127.0.0.1:${port}`));
}
