// The gateway: a virtax host service, and the only thing an agent's machine can reach.
//
// Two doors. The machines' door is on the service's address. An agent written for us asks for an effect by name, with a
// key. A program that knows nothing of us calls a website, whose name means this address inside the machine: we answer
// in the website's place, over HTTPS too, and hold what was asked. When the website's route names a guess, the answer
// is served at once once the machine is saved — see `called` — and the relay in the machine asks for the truth later.
// A website that a person named for it is asked at once instead, and nothing of that is held: see src/at-once.ts.
// Machines of one group call each other by name in the same way, and are given what was said by src/group.ts.
// The operator's door is a Unix socket on the server: machines reach every port of this address, so nothing that
// commits or undoes may listen on one.
import { isUtf8 } from "node:buffer";
import { randomUUID, X509Certificate } from "node:crypto";
import { chmodSync, readFileSync, rmSync } from "node:fs";
import { type IncomingMessage, type RequestListener, type Server, type ServerResponse, createServer } from "node:http";
import { createServer as createTlsServer } from "node:https";
import type { Socket } from "node:net";
import type { TLSSocket } from "node:tls";
import { dirname, join } from "node:path";
import { hostServiceRuntime } from "virtax";
import { askAtOnce as askTheSite } from "./at-once.ts";
import { type Group, HUB, groupDoor } from "./group.ts";
import { type Code, type Command, type Effect, type Ledger, GRANT, Refused, type Web, askedAtOnce, canStandIn, effectsOn, forTheMachine, groupNow, leftBehind, manifestOf, path, refusedAgain, toFinish, toRelease, toRewind, toSave, truthOf, waitsOn } from "./ledger.ts";
import { Lines, hungUp } from "./lines.ts";
import { receiptOf } from "./receipt.ts";
import { type Routes, Sender, askAtOnce, crashPoint, filled, idPlaces, matchesStatus, trueIds, verdict } from "./sender.ts";
import { Store } from "./store.ts";

const LARGEST = 256 * 1024;
/** What we read of a request that is refused for its size, so that an honest program hears why and a hostile one costs little. */
const THROWN_AWAY = 32 * 1024 * 1024;
/** Connections one address may have at once: enough for a program that asks in parallel. */
export const CONNECTIONS = 128;
/** How long an ordinary program waits for a checkpoint to end, a checkpoint for programs to read their answers, and we
 *  for a program to close its connection once it has its answer. */
/** `gate`: a save closes the gate, so this is longer than any save is waited for (src/controller.ts). */
const MS = { gate: 90_000, guess: 30_000, quiet: 2_000, close: 10_000 };
/** What a caller is told when the history its request stood on has moved — a checkpoint took it, or an undo did: ask again. */
const MOVED = "the machine's history moved while this was asked; ask again";
const STATUS: Record<Code, number> = {
  // 503: ask again. A machine just started from a point runs for a moment before it is bound to its history.
  "unknown-machine": 503, "gate-closed": 503,
  "not-found": 404, "key-reused": 422, "already-left": 409,
  "too-much": 429, "too-large": 413, "half-read": 409, "below-commit": 409, "gate-open": 409, "wrong-state": 409, "manifest-changed": 409, gone: 502, "not-an-ancestor": 409, "save-first": 409, expired: 409,
};

const reply = (response: ServerResponse, status: number, body: unknown, more?: Readonly<Record<string, string>>): void => {
  // One request per connection: an address can pass to another machine, a connection must not outlive that.
  const headers = { "content-type": "application/json", connection: "close", ...(status === 503 ? { "retry-after": "1" } : {}), ...more };
  const text = `${JSON.stringify(body)}\n`;
  const { req: request } = response;
  if (request.complete) return void response.writeHead(status, headers).end(text);
  // It still sends. Were we to hang up now, its connection could break before it has read this. So it is told at once,
  // and we hang up when it is done. What it sends is thrown away: up to `THROWN_AWAY`, and for `requestTimeout` at most.
  response.writeHead(status, { ...headers, "content-length": Buffer.byteLength(text) }).write(text);
  const over = (): void => void response.end();
  let left = THROWN_AWAY;
  request.on("data", (chunk: Buffer) => void ((left -= chunk.length) < 0 && over()));
  request.once("end", over).once("close", over).resume();
};
const refuse = (response: ServerResponse, error: unknown): void => {
  if (error instanceof SyntaxError) return reply(response, 400, { error: "not-json" });
  if (error instanceof Refused) return reply(response, STATUS[error.code], { error: error.code, message: error.message, ...(error.effect ? { effect_id: error.effect } : {}) });
  console.error(error);
  reply(response, 500, { error: "internal" });
};
async function read(request: IncomingMessage, largest = LARGEST): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const within = (size: number): void => {
    if (size > largest) throw new Refused("too-large", `a request may have ${largest} bytes`);
  };
  within(Number(request.headers["content-length"] ?? 0));
  let size = 0;
  // A refusal leaves the connection open, for the answer.
  for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    within((size += chunk.length));
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
/** Every byte as it was, or nothing when it is not text. */
const textOf = (body: Buffer): string | undefined => (isUtf8(body) ? body.toString("utf8") : undefined);
const jsonOf = (body: Buffer): string => {
  const text = textOf(body);
  if (text === undefined) throw new SyntaxError("not UTF-8");
  // Only checked, never rewritten: the reviewer sees and the receiver gets the very text that was asked for.
  JSON.parse(text);
  return text;
};

/** Of one connection only, or made anew when it is sent. */
const NOT_KEPT = new Set(["host", "content-length", "idempotency-key", "x-undo-key", "x-undo-method", "x-undo-poll", "accept-encoding", "expect", "connection", "keep-alive", "te", "trailer", "transfer-encoding", "upgrade", "proxy-connection"]);
/** The gateway has the credentials. What a program brings of its own goes no further, and into no file of ours. */
const CREDENTIAL = /(authorization|auth|cookie|key|token|secret|password)$/;

/** A program's request to a website, as it will be sent. `inside`: to another machine of its group. That stays in our world,
 *  and the program there may ask for a password or a key as it would without us, so all of it is passed on. */
export function webOf(request: IncomingMessage, binary: boolean, inside = false): Web {
  const { method = "", url = "" } = request;
  if (!url.startsWith("/") || !URL.canParse(`http://website${url}`)) throw new SyntaxError("not a path");
  // As it will be sent, so that this is what the reviewer sees: `/a/../b` is `/b`.
  const { pathname, search } = new URL(`http://website${url}`);
  const all = Object.entries(request.headers).filter(([name]) => !NOT_KEPT.has(name) || (inside && name === "idempotency-key")).map(([name, value]) => [name, String(value)] as const);
  const without = all.filter(([name]) => !inside && CREDENTIAL.test(name)).map(([name]) => name);
  return {
    method, path: pathname + search, headers: Object.fromEntries(all.filter(([name]) => !without.includes(name))),
    ...(without.length ? { without } : {}), ...(binary ? { binary } : {}),
  };
}

/** Which machine has this address now, by the worker's word and never by the caller's. */
export type WhoIs = (address: string) => Promise<string | undefined>;

/** What the sites say. A name alone, `api.example.com`, stands for a website, held as ever. `site:POST` names a
 *  method whose requests to that site are **asked at once**: the request leaves as it is written down, and the
 *  true answer comes back to the program — in pieces, if the site answers in pieces. Only a person who sets up
 *  the gateway can name a site for this, for it is a hole dug in "nothing leaves", on purpose: what an agent
 *  asks its model must leave, or no agent works inside the machine. A site may be named both ways, one method
 *  at once and the rest held. */
export function namedSites(sites: readonly string[]): { held: ReadonlySet<string>; once: ReadonlyMap<string, ReadonlySet<string>> } {
  const held = new Set<string>();
  const once = new Map<string, Set<string>>();
  for (const entry of sites) {
    const at = entry.lastIndexOf(":");
    const [name, method] = at > 0 ? [entry.slice(0, at), entry.slice(at + 1).toUpperCase()] : [entry, ""];
    if (method) (once.get(name) ?? once.set(name, new Set()).get(name)!).add(method);
    else held.add(name);
  }
  return { held, once };
}

/** `sites`: the routes that stand for a website, each called by the website's name — or by `name:METHOD`, which
 *  names a method that is asked at once instead of held (see `namedSites`). `relay`: the fingerprint of the
 *  site's own certificate, which the relay alone can present as a TLS client of ours — it is given the site's key,
 *  and a program without it is held the ordinary way and never given a guess. Left out, the door cannot tell, and
 *  every connection on a guessed site is answered as the relay's; the deployment always tells us. `told`: a program
 *  has the true answer after a wrong guess, so what waited behind that request may go on. */
export function machinesDoor(store: Store, routes: Routes, whoIs: WhoIs, sites: readonly string[] = [], lines = new Lines(), relay?: string, told = (): void => {}, group: Group = {}): RequestListener {
  const { held: heldSites, once } = namedSites(sites);
  const named = Object.keys(routes).filter((route) => !heldSites.has(route) && !once.has(route));
  // The relay presents the site's own certificate as a TLS client of ours: it is the one connection that may be
  // given a guess, for it holds the program's connection open and asks for the truth later. A program that
  // reaches us itself — a machine without the relay, or one on plain HTTP — is held the ordinary way, and is
  // never given a guess, for nothing would tell it the truth.
  const isRelay = (request: IncomingMessage): boolean => relay === undefined || (request.socket as TLSSocket).getPeerCertificate?.()?.fingerprint256 === relay;
  const inGroup = groupDoor(store, group, lines, { read, reply, crashPoint });
  const held = (response: ServerResponse, segment: string | undefined, asked: (effect: Effect) => boolean): void => {
    crashPoint("after-held");
    // The machine's history moved while we were asking — a checkpoint took it, or an undo took the effect away.
    // There is nothing here to hold on to: the caller is told to ask again, instead of a crash it cannot read.
    const effect = segment === undefined ? undefined : effectsOn(store.ledger, segment).findLast(asked);
    if (effect === undefined)
      return reply(response, 503, { error: "gate-closed", message: MOVED });
    // On a route that names a guess, the mark tells the relay to wait and ask again: the true answer is still to come.
    return reply(response, 202, { status: effect.state, effect_id: effect.id, message: "held outside this machine; it leaves when a person commits it" },
      effect.guess !== undefined ? { "x-undo": "held" } : undefined);
  };

  /** A site that was named to be asked at once: what the program asked leaves now, as it is, and the true answer
   *  comes back to the program as the site gives it — in pieces, if it gives it in pieces. It is written down
   *  first, like every effect, so an undo names it: what an agent asks its model leaves even from a branch that
   *  is undone, and the audit is how that is said, not hidden. The route's token, which only the gateway has,
   *  goes out in place of whatever credential the program brought, which is left out and never reaches the site. */
  const atOnce = async (site: string, machine: string, body: Buffer, request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const { ledger } = store;
    const text = textOf(body);
    const web = webOf(request, text === undefined);
    const key = request.headers["idempotency-key"];
    lines.follow(request.socket, MS.close);
    // Written down before the first byte leaves, so a crash cannot lose what was asked, and an undo cannot hide it.
    const event = store.run({
      do: "ask", machine, ...(typeof key === "string" && key ? { key } : {}), route: site, body: text ?? body.toString("base64"), web, repeat: true, atOnce: true,
    });
    // This handler's own effect, as the guessed requests' is: by the key, on the history the caller stands on now.
    const effect = event?.is === "asked" ? ledger.effects.get(event.effect)
      : ledger.open.get(machine) !== undefined && typeof key === "string" ? effectsOn(ledger, ledger.open.get(machine)!).find((each) => each.key === key) : undefined;
    if (effect === undefined)
      return reply(response, 503, { error: "gate-closed", message: MOVED });

    // What the site said, as it was written down: the program is given the true answer it may already hold.
    const again = (): void => {
      const said = truthOf(effect)!;
      const where = said.indexOf(" ");
      response.writeHead(Number(said.slice(0, where)), { "content-type": "application/json", connection: "close" }).end(said.slice(where + 1));
    };
    if (truthOf(effect) !== undefined) return again();
    if (effect.state === "unknown")
      return reply(response, 502, { error: "in-doubt", message: "this request left once, and nobody knows what came of it; a person must say (undo settle), and a new question is asked with a new key" });
    if (effect.state === "sending") {
      // Another request with this key is on its way: wait for its answer, as the guess's relay does.
      await lines.until(() => hungUp(request.socket) || truthOf(effect) !== undefined, MS.gate);
      return truthOf(effect) !== undefined ? again() : void response.destroy();
    }
    crashPoint("after-asked-once");

    // Never sent, or asked for the first time: it goes out now. `sending` is on the disk before the first byte leaves.
    store.run({ do: "send", effect: effect.id });
    let started = false;
    const piecewise = {
      head: (status: number, type: string | undefined): void => {
        started = true;
        response.writeHead(status, { "content-type": type ?? "application/octet-stream", connection: "close" });
      },
      piece: (piece: string): void => {
        if (!started) piecewise.head(200, "application/json");
        response.write(piece);
      },
    };
    const outcome = await askAtOnce(routes[site]!, effect, piecewise);
    store.run({ do: "settle", effect: effect.id, ...outcome });
    if (started) return void response.end();
    // Nothing came of the site while the program still waited: it is not left with a silence.
    const said = outcome.as === "unknown" ? 502 : Number(outcome.answer.slice(0, 3));
    reply(response, said, { error: outcome.as === "unknown" ? "the site did not answer" : outcome.answer.slice(4) });
  };

  /** From a program that knows nothing of us: it cannot be asked to try again, so where we can it waits instead. */
  const called = async (site: string, machine: string, body: Buffer, request: IncomingMessage, response: ServerResponse): Promise<void> => {
    // A method that the person named for this site is asked at once, whatever it is: they named it.
    const method = (request.method ?? "").toUpperCase();
    if (once.get(site)?.has(method)) return atOnce(site, machine, body, request, response);
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(request.method ?? "")) return reply(response, 403, { error: "not-held", message: `only what changes something is held; ${request.method} to ${site} is not let through` });
    const { ledger } = store;
    const { socket } = request;
    const text = textOf(body);
    const web = webOf(request, text === undefined);
    const key = request.headers["idempotency-key"];
    const guess = routes[site]?.guess;
    const relayed = isRelay(request);

    lines.follow(socket, MS.close);
    // Its gate is closed for a checkpoint, or it is a copy that runs already and is not bound to its history yet.
    const over = (): boolean => !ledger.open.has(machine) && [...ledger.segments.values()].some((segment) => segment.machine === machine);
    await lines.until(() => hungUp(socket) || over() || (ledger.open.has(machine) && !ledger.gated.has(machine)), MS.gate);
    // It gave up. It may ask again, and this one was never written down.
    if (hungUp(socket)) return;

    // `repeat`: it could not say that it knows this has left before. The reviewer is told instead.
    // A guess is recorded only for the relay's connections: a machine without the relay is held the ordinary way,
    // and none of its programs is given a guess, so none is judged against a guess it never saw.
    // Every ask carries the time and the grant it was born with — how long it may wait for a person, how often
    // the same request under its key may be asked again — for the ledger keeps no clock and knows no routes.
    const event = store.run({
      do: "ask", machine, ...(typeof key === "string" && key ? { key } : {}), route: site, body: text ?? body.toString("base64"), web, repeat: true,
      at: Date.now(), ttl: (routes[site]?.ttl ?? GRANT.ttl) * 1000, uses: routes[site]?.uses ?? GRANT.uses,
      ...(guess === undefined || !relayed ? {} : { guess, ignored: routes[site]?.ignore ?? [], equivalentStatuses: routes[site]?.equivalentStatuses ?? [] }),
    });

    if (guess === undefined || !relayed) {
      lines.took(machine, socket);
      return held(response, ledger.open.get(machine), (effect) => (key ? effect.key === key : effect.key === undefined));
    }
    crashPoint("after-asked");

    // A route that names a guess: the program waits here for its answer, and the machine is SAVED while it does.
    // Nothing is taken in `lines` for this request, so the checkpoint may fall. The guess is served once the
    // checkpoint that holds this request is sealed. Whoever asks again with the same key — the relay of a machine
    // that was rewound after a wrong guess — is given the true answer instead, on a connection of its own.
    const answer = (effect: Effect): void => {
      // The program has the true answer: this request no longer blocks the ones after it. The true ids in it are
      // mapped back to the made-up ones they stand for: the machine never learns the difference.
      if (effect.verdict === "wrong") {
        store.run({ do: "told", effect: effect.id, to: machine });
        crashPoint("after-told");
        told();
      }
      reply(response, 200, { status: effect.state, effect_id: effect.id, answer: forTheMachine(ledger, truthOf(effect)!) }, { "x-undo": "answer" });
    };

    // This handler's own effect, never another's: a request without a key always makes a new one. Only one with a key can
    // have been asked before. It is then looked for by that key on the history the caller stands on now, and not under
    // the machine it was first asked by: a machine that was put back has a new id, and its relay kept the key in memory.
    // The history may have moved meanwhile (a checkpoint, an undo): then the effect is not here, and the relay is
    // told to ask again, not given a crash.
    const effect = event?.is === "asked" ? ledger.effects.get(event.effect)
      : ledger.open.get(machine) !== undefined ? effectsOn(ledger, ledger.open.get(machine)!).find((each) => each.key === key) : undefined;
    if (effect === undefined)
      return reply(response, 503, { error: "gate-closed", message: MOVED });
    if (truthOf(effect) !== undefined) return answer(effect);
    // A copy of the machine that asked: held, as ever, until a person commits. The relay asks again. The machine that
    // asked itself waits for its guess below, also when the gateway died before it was served.
    if (effect.machine !== machine) return held(response, ledger.open.get(machine), (each) => each.id === effect.id);
    const waited = await lines.until(
      () => hungUp(socket) || truthOf(effect) !== undefined || ledger.segments.get(effect.segment)?.state !== "open",
      MS.guess,
    );
    if (hungUp(socket)) return;
    if (truthOf(effect) !== undefined) return answer(effect);
    if (!waited || ledger.segments.get(effect.segment)?.state !== "sealed")
      return reply(response, 503, { error: "gate-closed", message: "no checkpoint was sealed while this waited; ask again" });
    // The guess may hold places for ids nobody can guess. The gateway makes ids up for them, long, random, and
    // unlike anything else, and writes them down before the guess is served, so a crash cannot lose what the
    // machine was given. From then on the true id goes out in its place, and the made-up one comes back in.
    if (!effect.made) {
      const ids = idPlaces(effect.guess!).map(() => `undoid${randomUUID().replaceAll("-", "").slice(0, 32)}`);
      if (ids.length) store.run({ do: "made", effect: effect.id, ids });
      crashPoint("after-made");
    }
    // The machine was saved at that instant, and the program is given the guess. What it asks for afterwards,
    // if the guess was wrong, is discarded by the undo, and the program is told the truth instead.
    response.writeHead(200, { "content-type": "application/json", connection: "close", "x-undo": "guess" }).end(`${filled(effect.guess!, effect)}\n`);
  };

  return async (request, response) => {
    try {
      const address = (request.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
      const site = (request.headers.host ?? "").toLowerCase().replace(/:\d+$/, "");
      const route = sites.includes(site) ? routes[site] : undefined;
      if (route?.atOnce) {
        const asks = await whoIs(address);
        if (asks === undefined) throw new Refused("unknown-machine", "this machine has no open history");
        return await askTheSite(store, site, route, asks, webOf(request, false), request, response, { read, reply });
      }
      if (site === HUB || site in group) {
        if (!isRelay(request)) return reply(response, 403, { error: "not-allowed", message: "only the relay in a machine speaks for its programs" });
        return await inGroup(site, () => whoIs(address), request, response);
      }
      const body = await read(request);
      // Asked after the body is in. A connection stays with the machine that opened it, whoever has the address later.
      const machine = await whoIs(address);
      if (machine !== undefined && (heldSites.has(site) || once.has(site))) return await called(site, machine, body, request, response);

      const segment = machine === undefined ? undefined : store.ledger.open.get(machine);
      if (machine === undefined || segment === undefined) throw new Refused("unknown-machine", "this machine has no open history");
      if (request.method === "GET" && request.url === "/effects") {
        return reply(response, 200, { effects: effectsOn(store.ledger, segment).map(({ id, route, state }) => ({ effect_id: id, route, state })) });
      }
      const name = /^\/effects\/([\w.-]+)$/.exec(request.url ?? "")?.[1];
      if (request.method !== "POST" || !name || !named.includes(name)) return reply(response, 403, { error: "not-allowed", routes: named });

      const key = request.headers["idempotency-key"];
      if (typeof key !== "string" || key === "") return reply(response, 400, { error: "no-key", message: "give an Idempotency-Key, the same one when you ask again" });
      store.run({
        do: "ask", machine, key, route: name, body: jsonOf(body), repeat: request.headers["undo-repeat"] === "yes",
        at: Date.now(), ttl: (routes[name]?.ttl ?? GRANT.ttl) * 1000, uses: routes[name]?.uses ?? GRANT.uses,
      });
      held(response, segment, (effect) => effect.key === key);
    } catch (error) {
      refuse(response, error);
    }
  };
}

/** What a machine is given at its start so that ordinary programs in it are held, and a copy of it lets go of dead connections. */
export interface Guest {
  readonly address: string;
  readonly sites: readonly string[];
  /** Those of `sites` that are asked at once. Their names always lead to the gateway itself: the relay has no part in them. */
  readonly atOnce?: readonly string[];
  /** The certificate authority that vouches for us under the websites' names, in PEM. */
  readonly ca: string;
  /** guest/cut.c, compiled, in base64. */
  readonly cut: string;
  /** Set only when a site's route names a guess: then HTTPS ends in the machine, at the relay, which asks the
   *  gateway for the programs. It gets the site's certificate and its key — a program with root could read the
   *  key and fool only the programs of its own machine, for machines cannot reach each other (doc 15). */
  readonly relay?: { readonly script: string; readonly cert: string; readonly key: string;
    /** No route names a guess: then only the machines of a group need it, and in the others nothing changes. */
    readonly onlyInGroup?: true };
  /** The names that the machines of the group have for each other. All of them have the relay. */
  readonly group?: readonly string[];
  /** Where the journal listens, when the cluster runs one: the second book that the relays tell of their
   *  machine's contacts, outside every machine (docs/19, src/journal.ts). */
  readonly journal?: string;
  /** A name for everything that infra/up.sh set this gateway up with. It waits for the gateway that says it. */
  readonly settings?: string;
}

/** What the operator may ask for. `ask`, `ask-at-once`, `send`, `retry` and `recover` are the gateway's own. `told` says the
 *  program has the truth in its hands: a person who has seen to that, or who accepts the loss, says so. */
const OPERATORS: ReadonlySet<string> = new Set(["begin", "close-gate", "open-gate", "seal", "bind", "restored", "undo", "forget", "commit", "settle", "pass", "refuse", "allow", "told"]);

export function operatorsDoor(store: Store, sender: Sender, guest?: Guest, lines = new Lines()): RequestListener {
  // The watcher asks this 20 times a second, and it follows from the ledger alone: nothing new is there until an event is.
  let guesses: { at: number; answer: object } | undefined;
  const guessesNow = (ledger: Ledger): object => {
    if (guesses?.at !== ledger.count)
      guesses = { at: ledger.count, answer: { save: toSave(ledger), rewind: toRewind(ledger), finish: toFinish(ledger), gated: [...ledger.gated].map(([machine, ticket]) => ({ machine, ticket })) } };
    return guesses.answer;
  };
  return async (request, response) => {
    try {
      const body = (await read(request)).toString("utf8");
      const { ledger } = store;
      if (request.method === "GET" && request.url === "/guest") return reply(response, 200, { guest: guest ?? null });
      if (request.method === "GET" && request.url === "/ledger") {
        return reply(response, 200, { segments: [...ledger.segments.values()], effects: [...ledger.effects.values()], messages: [...ledger.messages.values()].map(({ id, segment, to, web }) => ({ id, segment, to, method: web?.method, path: web?.path.replace(/\?.*/s, "") })), replies: [...ledger.replies.values()].map(({ id, segment, message }) => ({ id, segment, message })) });
      }
      if (request.method === "GET" && request.url === "/guesses") return reply(response, 200, guessesNow(ledger));
      if (request.method === "GET" && request.url === "/group") return reply(response, 200, { machines: groupNow(ledger), back: toRewind(ledger).filter(({ name }) => name !== undefined).length });
      const receipt = /^\/receipt\/(\w+)$/.exec(request.url ?? "")?.[1];
      if (request.method === "GET" && receipt) {
        const said = receiptOf(store, receipt);
        return said === undefined ? reply(response, 404, { error: "not-found", message: `there is no effect ${receipt}` }) : reply(response, 200, said);
      }
      const checkpoint = /^\/checkpoints\/(\w+)$/.exec(request.url ?? "")?.[1];
      if (request.method === "GET" && checkpoint) {
        // `asked`: what left at once, without a commit, from this history and before it — the audit of the sites
        // a person named for this, which no undo takes back. `atOnce` counts the route-named ones, which are not
        // effects: both are said, for each kind of site is named its own way, and neither comes back with an undo.
        return reply(response, 200, {
          path: path(ledger, checkpoint), releases: toRelease(ledger, checkpoint), manifest: manifestOf(ledger, checkpoint),
          atOnce: askedAtOnce(ledger, checkpoint), refusedAgain: refusedAgain(ledger, checkpoint), waits: waitsOn(ledger, checkpoint),
          asked: effectsOn(ledger, checkpoint).filter((effect) => effect.atOnce),
        });
      }
      const [, machine, back] = /^\/undone\/(\w+)\/(\w+)$/.exec(request.url ?? "") ?? [];
      if (request.method === "GET" && machine && back) return reply(response, 200, { left: leftBehind(ledger, machine, back) });
      if (request.method === "POST" && request.url === "/commit") {
        const reviewed = JSON.parse(body) as { checkpoint: string; manifest: string; even?: boolean }[];
        // Nothing is sent before all of it is written down: the answer to one could name the true id that another carries, and
        // then that would not be what was reviewed any more. The time is ours, so the ledger can check a grant's TTL.
        const committed = store.runAll(reviewed.map(({ checkpoint, manifest, even }) => ({ do: "commit", checkpoint, manifest, at: Date.now(), ...(even ? { even: true } : {}) }))).length;
        crashPoint("after-commit");
        await sender.drain();
        return reply(response, 200, { committed });
      }
      if (request.method !== "POST" || request.url !== "/run") return reply(response, 404, { error: "not-found" });

      const command = JSON.parse(body) as Command;
      if (!OPERATORS.has(command.do)) throw new Refused("wrong-state", `an operator cannot ${command.do}`);
      // The commit is stamped with our clock, so the ledger can check a grant's TTL without one of its own.
      if (command.do === "commit" && command.at === undefined) command.at = Date.now();
      // An answer is how the settle says what came of it. Without one, the steps below would read what is not there.
      if (command.do === "settle" && typeof command.answer !== "string")
        throw new Refused("wrong-state", "a settle says what came of it: an answer such as `200 {\"status\":\"paid\"}`");
      if (command.do === "begin" && command.name !== undefined && !guest?.group?.includes(command.name))
        throw new Refused("not-found", `the gateway was not set up with a machine called ${command.name}`);
      if (command.do === "refuse" && !(typeof command.reason === "string" && command.reason.trim()))
        throw new Refused("wrong-state", "a no needs a reason: the program that asked is told it");
      // A person settles by hand: the true ids are learned here too, in the same durable step as the settle, so a
      // crash cannot lose what was sent in their place.
      if (command.do === "settle" && command.as === "sent") {
        const effect = ledger.effects.get(command.effect);
        if (effect?.guess !== undefined && /^\d{3} /.test(command.answer)) {
          // A person can resolve a differently shaped body by supplying the true IDs.
          // That override cannot turn an unexpected status into a confirmation.
          if (!matchesStatus(effect, command.answer.slice(0, 3))) command.verdict = "wrong";
          else if (!command.truth?.length || !effect.made?.length) command.verdict = verdict(undefined, effect, "sent", command.answer)!;
        }
        if (effect?.made && effect.guess) {
          const truth = command.truth ?? trueIds(effect.guess, command.answer.replace(/^\d{3} /, ""));
          if (truth.length === effect.made.length && truth.every(canStandIn)) command.truth = truth;
          else if (truth.length === effect.made.length) {
            // As when the answer comes by itself: the guess was wrong, and the program is told these ids as they are.
            if (!/^\d{3} /.test(command.answer)) command.answer = `200 ${filled(effect.guess, { ...effect, made: truth })}`;
            command.verdict = "wrong";
            delete command.truth;
          }
        }
      }
      // A program may still wait for this answer, and can read only one with a status. If a person has no more to say
      // than what became of it, then what went through is what was guessed.
      if (command.do === "settle" && !/^\d{3} /.test(command.answer)) {
        const effect = ledger.effects.get(command.effect);
        if (effect?.guess !== undefined)
          command.answer = command.as === "sent" ? `200 ${filled(effect.guess, effect)}` : `402 ${JSON.stringify({ error: "it did not go through" })}`;
      }
      const event = store.run(command);
      lines.changed();
      crashPoint(`after-${command.do}`);
      if (event?.is === "gate-closed" && !(await lines.quiet(event.machine, MS.quiet))) {
        store.run({ do: "open-gate", machine: event.machine, ticket: event.ticket });
        lines.changed();
        throw new Refused("half-read", "a program in this machine has an answer that it has not finished reading; try again");
      }
      if (["commit", "settle", "pass", "told"].includes(command.do)) await sender.drain();
      reply(response, 200, { event: event ?? null });
    } catch (error) {
      refuse(response, error);
    }
  };
}

/** The machines' door takes few connections of each address, one request on each and none for long, so that no guest can
 *  shut out another. A second request on a connection would never be answered: we have said that we close it. */
export function guarded(door: RequestListener, tls?: { cert: string; key: string }): Server {
  const limits = { headersTimeout: 5_000, requestTimeout: 10_000, connectionsCheckingInterval: 1_000 };
  const asked = new WeakSet<Socket>();
  const once: RequestListener = (request, response) => {
    if (asked.has(request.socket)) return void request.socket.destroy();
    asked.add(request.socket);
    door(request, response);
  };
  // A client certificate is asked for, but not demanded: a program that reaches us itself, without the relay,
  // presents none, and is held the ordinary way. Whether the certificate is the site's own is told by the
  // fingerprint, where the guess is served.
  const server = tls ? createTlsServer({ ...limits, handshakeTimeout: 5_000, requestCert: true, rejectUnauthorized: false, ...tls }, once) : createServer(limits, once);
  const open = new Map<string, number>();
  server.on("connection", (socket) => {
    const from = socket.remoteAddress ?? "";
    const count = (open.get(from) ?? 0) + 1;
    open.set(from, count);
    socket.once("close", () => (open.get(from) === 1 ? open.delete(from) : open.set(from, open.get(from)! - 1)));
    if (count > CONNECTIONS) socket.destroy();
  });
  return server;
}

const listening = (server: Server, at: { path: string } | { host: string; port: number }): Promise<void> =>
  new Promise((done, failed) => server.once("error", failed).listen(at, done));

if (import.meta.main) {
  const runtime = await hostServiceRuntime();
  const config = runtime.config as unknown as { settings: string; routes: Routes; sites: { names: string[]; ca: string; cert: string; key: string }; group?: Group; journal?: string };
  const { routes, settings, group = {}, journal } = config;
  const text = (base64: string): string => Buffer.from(base64, "base64").toString("utf8");
  const sites = { names: config.sites.names, ca: text(config.sites.ca), cert: text(config.sites.cert), key: text(config.sites.key) };
  for (const [name, { token }] of Object.entries(routes)) if (token && !process.env[token]) throw new Error(`the route ${name} needs ${token}, which is not set`);
  for (const [name, { atOnce, guess, equivalentStatuses, outsideTools }] of Object.entries(routes)) {
    if (outsideTools !== undefined && (typeof outsideTools !== "boolean" || !atOnce)) throw new Error(`the route ${name} needs atOnce for outsideTools, which is true or false`);
    if (equivalentStatuses !== undefined && (guess === undefined || !Array.isArray(equivalentStatuses) ||
      equivalentStatuses.some((code) => !Number.isInteger(code) || code < 200 || code > 299)))
      throw new Error(`the route ${name} needs a guess and a list of HTTP success codes for equivalentStatuses`);
    if (!atOnce) continue;
    if (!sites.names.includes(name) || guess !== undefined) throw new Error(`the route ${name} is asked at once, so it must stand for a website and have no guess`);
    for (const what of atOnce) if (!/^[A-Z]+ \/[^\s?#]*$/.test(what)) throw new Error(`the route ${name} asks at once for ${JSON.stringify(what)}, which is not a method and a path, such as "POST /v1/ask"`);
  }
  for (const [name, { ttl, uses }] of Object.entries(routes)) {
    if (ttl !== undefined && (!Number.isFinite(ttl) || ttl <= 0)) throw new Error(`the route ${name} needs a ttl in seconds, a positive number`);
    if (uses !== undefined && (!Number.isInteger(uses) || uses < 1)) throw new Error(`the route ${name} needs a uses count, a whole number of 1 or more`);
  }
  for (const name of sites.names) {
    const url = routes[name]?.url;
    if (url === undefined || new URL(url).href !== `${new URL(url).origin}/`) throw new Error(`the website ${name} needs a route whose url is only where it is, such as https://${name}`);
  }
  for (const [name, port] of Object.entries(group)) {
    if (name in routes || name === HUB || name !== name.toLowerCase()) throw new Error(`${name} cannot be the name of a machine: it stands for something else, or has capitals`);
    // Else no program would believe us under that name, and nobody would hear why.
    if (!sites.cert || new X509Certificate(sites.cert).checkHost(name) === undefined) throw new Error(`the certificate is not for the machine ${name}: in GROUP, write each name in quotes`);
    if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error(`the machine ${name} needs the port that its program listens on, not ${port}`);
  }
  if (journal !== undefined && !/^[^:\s]+:\d{1,5}$/.test(journal)) throw new Error(`journal must be the address and port that the journal listens at, not ${JSON.stringify(journal)}`);
  // What machines of a group say to each other is kept here, passwords included.
  process.umask(0o077);
  // Beside the service's files, not among them: a new image replaces those.
  const home = dirname(process.argv.find((argument) => argument.startsWith("--config="))!.slice("--config=".length));
  const lines = new Lines();
  const store = new Store(join(home, "ledger.db"), () => lines.changed());
  const sender = new Sender(store, routes);
  store.run({ do: "recover" });

  const socket = join(home, "operator.sock");
  rmSync(socket, { force: true });
  // When a website's route names a guess, HTTPS ends in the machine, at the relay: its certificate is the site's.
  const guessed = sites.names.filter((name) => routes[name]?.guess !== undefined);
  const guest: Guest = {
    settings, address: runtime.listen, sites: sites.names, atOnce: sites.names.filter((name) => routes[name]?.atOnce), ca: sites.ca, cut: readFileSync(new URL("../cut", import.meta.url), "base64"),
    ...(Object.keys(group).length ? { group: Object.keys(group) } : {}),
    ...(journal ? { journal } : {}),
    ...(guessed.length || Object.keys(group).length ? { relay: { script: readFileSync(new URL("../relay.py", import.meta.url), "utf8"), cert: sites.cert, key: sites.key, ...(guessed.length ? {} : { onlyInGroup: true as const }) } } : {}),
  };
  await listening(createServer(operatorsDoor(store, sender, guest, lines)), { path: socket });
  chmodSync(socket, 0o600);
  const door = machinesDoor(store, routes, async (address) => (await runtime.whoIs(address))?.id, sites.names, lines, sites.cert ? new X509Certificate(sites.cert).fingerprint256 : "", () => void sender.drain().catch(console.error), group);
  await listening(guarded(door), { host: runtime.listen, port: 80 });
  if (sites.cert) await listening(guarded(door, sites), { host: runtime.listen, port: 443 });
  console.log(`the gateway listens on ${runtime.listen}, ${store.ledger.count} events kept`);
  await sender.drain();
}
