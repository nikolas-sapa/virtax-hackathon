// The ledger: which effects an agent asked for, on which history, and what became of each.
//
// Pure: no I/O, no clock, no randomness. `decide` turns a command into at most one event or refuses it;
// `evolve` applies an event. The store makes that one event durable before anyone hears of it, so every
// command is atomic: a crash leaves it wholly done or not done at all.
//
// History is a tree of segments. A checkpoint seals an agent's open segment and opens the next. A fork or an
// undo opens a segment below an older checkpoint. An effect belongs to the segment it was asked for in.
//
// Machines of a group also hear from each other. What a machine heard belongs to the segment it heard it in, and ties that
// segment to the one that said it. So a segment has a past on several machines, and a wrong guess in it undoes it, on
// whatever machine the guess was made. docs/19-a-belief-that-spread.md has the rules.

export type EffectState = "held" | "approved" | "sending" | "sent" | "rejected" | "unknown" | "discarded";

/** What a program that knows nothing of us asked of a website, in full: whatever is sent is here to be reviewed. */
export interface Web {
  readonly method: string;
  /** With its query, written as it will be sent. */
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  /** Headers that held the program's own credentials. They are neither kept nor sent. */
  readonly without?: readonly string[];
  /** The body is not text: here it is in base64. */
  readonly binary?: true;
}

export interface Effect {
  readonly id: string;
  readonly segment: string;
  readonly machine: string;
  /** The guest's Idempotency-Key. It lives in guest memory, so a restored guest asks again with the same one.
   *  Ordinary programs give none: then every request is an effect of its own. */
  readonly key?: string;
  readonly route: string;
  readonly body: string;
  readonly web?: Web;
  /** Without a key, and the same as this earlier one: meant twice, or asked again after an answer was lost. */
  readonly like?: string;
  /** An effect of an undone history that already left and that this one repeats, acknowledged by the agent. */
  readonly repeats?: string;
  /** On a route that names a guess: the fixed answer the program is given at once, which the reviewer sees.
   *  The machine is saved while the program waits for it, and after a wrong guess is rewound to that moment. */
  readonly guess?: string;
  /** The site this went to was named to be asked at once: it left without a commit, and no undo takes it back.
   *  What an agent asks its model leaves even from a branch that is undone — the hole in "nothing leaves" that
   *  a person digs when they name a site for this. It is written down here all the same, and an undo names it. */
  readonly atOnce?: true;
  /** The fields of the true answer that the route says do not matter, which the reviewer sees too. */
  readonly ignored?: readonly string[] | undefined;
  readonly equivalentStatuses?: readonly number[];
  /** When it was asked, in milliseconds: the gateway's clock, written here because the ledger keeps none of its own.
   *  With `ttl` this is the age a grant may reach while it waits for a person. */
  readonly at?: number;
  /** How long this request may sit held before its grant expires, in milliseconds: six hours unless the route says otherwise. */
  readonly ttl?: number;
  /** How often the same request under its key may be asked again before the grant is spent. */
  readonly uses?: number;
  /** How many times the answer of a guessed ask has been given out for this grant: once for the ask itself,
   *  once for every ask again under its key. What bounds it is `uses`. */
  served?: number;
  /** The true answer against the guess. Missing when nobody can tell, such as after a timeout: a person decides. */
  verdict?: "right" | "wrong";
  /** A program was given the true answer, on a copy or on the machine that asked: this request no longer blocks the
   *  ones after it, except those of a machine that went on with the wrong guess. */
  told?: true;
  /** The machine that asked has the true answer itself, or a person says that it needs no rewind. */
  heard?: true;
  /** The ids we made up and put in the guess, in the places the route's guess names. Written down before the guess
   *  is served, so a crash cannot lose what the machine was given. */
  made?: readonly string[];
  /** The true ids, learned when the true answer came, in the same places. Written in the same durable step as the
   *  settle, so a crash cannot lose what was sent in their place. */
  truth?: readonly string[];
  state: EffectState;
  answer?: string;
  /** Rejected, and a person said that the ones after it may go on. */
  passed?: true;
  /** Rejected by a person and never sent, and why. The program hears it as the true answer, instead of the guess. */
  refused?: string;
  /** That no counts for the very same request too, whenever this agent asks it again, until a person allows it. */
  always?: true;
  /** A person said no to that one, which was the same. With `refused` too, this one was answered with that no. */
  no?: string;
}

/** What one machine of a group says to another. It stays inside our world, so nobody has to approve it. */
export interface Message {
  readonly id: string;
  /** Where the sender stood when it said this. If that is undone, nobody may hear it any more. */
  readonly segment: string;
  /** The first segment of the machine that it is for, which stays the same when that machine is put back as a new one. */
  readonly to: string;
  readonly key: string;
  readonly body: string;
  readonly web?: Web;
}
/** An answer to a message. The one who answers may be put back, hear the message again, and give another. */
export interface Reply {
  readonly id: string;
  readonly segment: string;
  readonly message: string;
  readonly answer: string;
}

export interface Segment {
  readonly id: string;
  readonly parent: string | null;
  readonly machine: string;
  /** open: takes effects. sealed: a checkpoint. void: undone, or lost to the branch that was committed. gone: its machine was
   *  removed here, and a person said so. Unlike in a void one, what was said here stays said: nobody goes back for it. */
  state: "open" | "sealed" | "void" | "gone";
  /** On a first segment: what the machine is called in its group. Without it, it is in none, and hears from nobody. */
  readonly name?: string;
  /** The messages and replies that the machine was given here, by their ids. */
  heard?: readonly string[];
  /** On the history that was committed. */
  committed?: true;
  /** The virtax point captured where this segment ends. */
  point?: string;
  label?: string;
  /** This machine was put back instead of that one, after an undo: one copy, and no second one. */
  insteadOf?: string;
  /** It runs, is rid of its dead connections, and the machine before it is gone: nothing of the undo is left to do. */
  restored?: true;
  /** The first of those that an undo gave up, and not a commit of another branch: a machine is owed in its place. */
  undone?: true;
  /** How often each thing was asked at once from here, such as "POST api.example.com/v1/ask". Such a request is not an
   *  effect: it was never held, and no undo takes it back. */
  atOnce?: Record<string, number>;
}

export interface Ledger {
  readonly segments: Map<string, Segment>;
  readonly effects: Map<string, Effect>;
  readonly messages: Map<string, Message>;
  readonly replies: Map<string, Reply>;
  /** Machine id to its one open segment. A machine that is not here may ask for nothing. */
  readonly open: Map<string, string>;
  /** Machines whose gate is closed because a capture is under way, each with the ticket of the latest closing. */
  readonly gated: Map<string, string>;
  count: number;
}

export type Command =
  /** `name`: what other machines call it. It is then in a group: it is never copied, and goes back only when it must. */
  | { do: "begin"; machine: string; name?: string }
  | { do: "ask"; machine: string; key?: string; route: string; body: string; web?: Web; guess?: string; ignored?: readonly string[] | undefined; equivalentStatuses?: readonly number[]; repeat?: boolean; atOnce?: true;
      /** The gateway writes when it was asked and what grant it was born with: the ledger keeps no clock and knows no routes. */
      at?: number; ttl?: number; uses?: number }
  /** On a route that says so, a request goes out and is not held. It is written down before it does. */
  | { do: "ask-at-once"; machine: string; what: string }
  /** A machine of a group says something to another, by its name. */
  | { do: "post"; machine: string; key: string; to: string; body: string; web?: Web }
  | { do: "reply"; machine: string; message: string; answer: string }
  /** A machine is given a message or a reply that brings no guess it does not depend on yet. The others come with a seal. */
  | { do: "give"; machine: string; what: string }
  /** `yield`: not while another checkpoint of this machine is being taken. */
  | { do: "close-gate"; machine: string; yield?: boolean }
  | { do: "open-gate"; machine: string; ticket: string }
  | { do: "seal"; machine: string; ticket: string; point: string; label?: string }
  | { do: "bind"; checkpoint: string; machine: string; insteadOf?: string }
  | { do: "restored"; machine: string }
  | { do: "undo"; machine: string; checkpoint: string }
  /** A person says that a machine of a group was removed and does not come back. Its name is free again. */
  | { do: "forget"; machine: string }
  | { do: "commit"; checkpoint: string; manifest: string;
      /** When the person committed (the gateway's clock): the TTL of what this releases is checked against it. */
      at?: number;
      /** Even though a grant in it has expired: the person read the refusal and says it may go anyway. */
      even?: boolean }
  | { do: "send"; effect: string }
  /** Sends one in doubt again. Only for a receiver that honours the key, so that twice does it once. */
  | { do: "retry"; effect: string }
  | { do: "settle"; effect: string; as: "sent" | "rejected" | "unknown"; answer: string; verdict?: "right" | "wrong"; truth?: readonly string[] }
  /** Lets the effects after a rejected one go on without it. */
  | { do: "pass"; effect: string }
  /** A person says no to one request that nobody has committed. `always`: and to the very same one from now on. */
  | { do: "refuse"; effect: string; reason: string; always?: boolean }
  /** A person takes back that a no counts from now on. What was refused stays refused. */
  | { do: "allow"; effect: string }
  /** A program was given the true answer, in the machine `to`. The gateway says so. Without `to`, a person does. */
  | { do: "told"; effect: string; to?: string }
  /** The gateway made ids up for the places in the route's guess, and writes them down before the guess is served. */
  | { do: "made"; effect: string; ids: readonly string[] }
  | { do: "recover" };

export type Event =
  | { is: "begun"; segment: string; machine: string; name?: string }
  | { is: "asked"; effect: string; machine: string; key?: string; route: string; body: string; web?: Web; guess?: string; ignored?: readonly string[] | undefined; equivalentStatuses?: readonly number[]; atOnce?: true; like?: string; repeats?: string; no?: string; refused?: string; at?: number; ttl?: number; uses?: number }
  | { is: "asked-again"; effect: string }
  | { is: "asked-at-once"; segment: string; what: string }
  | { is: "posted"; message: string; machine: string; key: string; to: string; body: string; web?: Web }
  | { is: "replied"; reply: string; machine: string; message: string; answer: string }
  | { is: "given"; machine: string; what: string }
  | { is: "gate-closed"; machine: string; ticket: string }
  | { is: "gate-opened"; machine: string }
  | { is: "sealed"; machine: string; point: string; label?: string; next: string; heard?: string[] }
  | { is: "bound"; checkpoint: string; machine: string; segment: string; insteadOf?: string }
  | { is: "restored"; machine: string }
  | { is: "undone"; machine: string; checkpoint: string; void: string[] }
  | { is: "forgotten"; machine: string }
  | { is: "committed"; checkpoint: string; void: string[] }
  | { is: "sending"; effect: string }
  | { is: "settled"; effect: string; as: "sent" | "rejected" | "unknown"; answer: string; verdict?: "right" | "wrong"; truth?: readonly string[] }
  | { is: "passed"; effect: string }
  | { is: "refused"; effect: string; reason: string; always?: true; also?: string[] }
  | { is: "allowed"; effects: string[] }
  | { is: "told"; effect: string; to?: string }
  | { is: "made"; effect: string; ids: readonly string[] }
  | { is: "recovered" };

export type Code =
  | "unknown-machine" | "gate-closed" | "gate-open" | "not-found" | "wrong-state" | "key-reused" | "already-left"
  | "manifest-changed" | "not-an-ancestor" | "below-commit" | "too-much" | "too-large" | "half-read" | "save-first" | "gone" | "expired";

export class Refused extends Error {
  readonly code: Code;
  readonly effect: string | undefined;
  constructor(code: Code, message: string, effect?: string) {
    super(message);
    this.code = code;
    this.effect = effect;
  }
}

export const empty = (): Ledger => ({ segments: new Map(), effects: new Map(), messages: new Map(), replies: new Map(), open: new Map(), gated: new Map(), count: 0 });

/** What one agent may ask for over its whole history, all branches together: the ledger is on the server's disk. */
export const MOST = { effects: 10_000, characters: 16 * 1024 * 1024, atOnce: 10_000 };

/** What a grant is by default, when the route says nothing: how long a held request may wait for a person, in
 *  seconds — six hours, so an overnight review still goes — and how often the same request under its key may be
 *  asked again before the grant is spent. A route's `ttl` and `uses` say otherwise; the gateway stamps them on
 *  the effect when it is asked. */
export const GRANT = { ttl: 6 * 60 * 60, uses: 3 };

/** Effects in these states reached the network, or may have: no undo takes them back. */
const LEFT: ReadonlySet<EffectState> = new Set(["sending", "sent", "unknown"]);

const segmentOf = (ledger: Ledger, id: string): Segment => {
  const segment = ledger.segments.get(id);
  if (!segment) throw new Refused("not-found", `there is no checkpoint ${id}`);
  return segment;
};
const effectOf = (ledger: Ledger, id: string): Effect => {
  const effect = ledger.effects.get(id);
  if (!effect) throw new Refused("not-found", `there is no effect ${id}`);
  return effect;
};
const openOf = (ledger: Ledger, machine: string): Segment => {
  const id = ledger.open.get(machine);
  if (id === undefined) throw new Refused("unknown-machine", `machine ${machine} has no open history`);
  return segmentOf(ledger, id);
};

/** The segments from the root down to `id`, both included. */
export function path(ledger: Ledger, id: string): Segment[] {
  const found: Segment[] = [];
  for (let at: string | null = id; at !== null; ) {
    const segment = segmentOf(ledger, at);
    found.unshift(segment);
    at = segment.parent;
  }
  return found;
}

/** Every segment at or below one of `roots`. A parent is always older than its children. */
function below(ledger: Ledger, roots: Iterable<string>): string[] {
  const found = new Set(roots);
  for (const segment of ledger.segments.values()) if (segment.parent !== null && found.has(segment.parent)) found.add(segment.id);
  return [...found];
}

/** The same for whoever asks it of many: it goes through the segments once. In the order of `ledger.segments`, from the oldest on. */
function allBelow(ledger: Ledger): { children(id: string): readonly Segment[]; below(root: Segment): Segment[] } {
  const children = new Map<string, Segment[]>(), age = new Map<Segment, number>();
  for (const segment of ledger.segments.values()) {
    age.set(segment, age.size);
    if (segment.parent === null) continue;
    const others = children.get(segment.parent);
    if (others) others.push(segment);
    else children.set(segment.parent, [segment]);
  }
  const of = (id: string): readonly Segment[] => children.get(id) ?? [];
  return {
    children: of,
    below: (root) => {
      const found = [root];
      for (const { id } of found) found.push(...of(id));
      return found.sort((one, other) => age.get(one)! - age.get(other)!);
    },
  };
}

/** The true answer as the world gave it, with its status, once it is known. Not what we wrote down about a request in doubt. */
export const truthOf = ({ state, answer }: Effect): string | undefined =>
  (state === "sent" || state === "rejected") && answer !== undefined && /^\d{3} /.test(answer) ? answer : undefined;

/** The first segment on `machine`'s way after `checkpoint`: an undo to there gives up all that is below it. */
const lineOf = (ledger: Ledger, machine: string, checkpoint: string): Segment | undefined => {
  const last = [...ledger.segments.values()].findLast((segment) => segment.machine === machine);
  return last && path(ledger, last.id).find(({ parent }) => parent === checkpoint);
};

/** Whether a history that goes on from `checkpoint` was committed, and not undone since. */
const committedAfter = (ledger: Ledger, checkpoint: string): boolean =>
  below(ledger, [checkpoint]).some((id) => id !== checkpoint && ledger.segments.get(id)!.committed && ledger.segments.get(id)!.state !== "void");

/** The effects on the way to `checkpoint`, in the order they were asked for. */
export function effectsOn(ledger: Ledger, checkpoint: string): Effect[] {
  const on = new Set(path(ledger, checkpoint).map((segment) => segment.id));
  return [...ledger.effects.values()].filter((effect) => on.has(effect.segment));
}

/** What a commit of `checkpoint` would release now. */
export const toRelease = (ledger: Ledger, checkpoint: string): Effect[] =>
  effectsOn(ledger, checkpoint).filter((effect) => effect.state === "held");

/** What was refused on the way to `checkpoint` because a person had said always to the same request. */
export const refusedAgain = (ledger: Ledger, checkpoint: string): Effect[] =>
  effectsOn(ledger, checkpoint).filter(({ no, refused }) => no !== undefined && refused !== undefined);

/** Names exactly what was reviewed; a commit is refused if it would release anything else. */
export const manifestOf = (ledger: Ledger, checkpoint: string): string =>
  toRelease(ledger, checkpoint)
    .map((effect) => {
      // The manifest says which bytes will be replaced by true ones: what is sent is what was reviewed, except
      // that each listed made-up id is replaced by the true one (promise 1). What is sent is the body, and where
      // on the website's path, and the headers of its own.
      const carrying = onTheWire(effect);
      const said = [...ledger.effects.values()]
        .flatMap(({ made, truth }): (readonly [string, string | undefined])[] => (made ? made.map((id, at) => [id, truth?.[at]] as const) : []))
        .filter(([id]) => carrying.includes(id))
        .map(([id, trueId]) => `${id}=${trueId ?? "the true id, not known yet"}`);
      return said.length ? `${effect.id}(${said.join(",")})` : effect.id;
    })
    .join(",") || "nothing";

/** Made-up ids look like this: long, random, and unlike anything else. A token that does not match this shape is
 *  never taken for one, and only ids the gateway itself made up and wrote down are replaced: a false positive would
 *  put a true id where the program made something up, and the machine must never learn the difference the other way
 *  round. A hashed, shortened or encoded id is not found; the id must be passed on as it is. */
const MADE_UP = /^undoid[0-9a-f]{32}$/;

export const looksMadeUp = (id: string): boolean => MADE_UP.test(id);

/** Whether a true id can take the place of one we made up, and be found again in later answers. A short one, such as
 *  "7", is in every answer by chance. One with other signs in it, such as "x&euros=999", would change the request
 *  around it, and not only the id that was reviewed. */
export const canStandIn = (id: string): boolean => /^[\w.~-]{8,}$/.test(id);

/** Applies `change` to a body as it will be sent. One that is not text is in base64 here: each byte is one character
 *  to `change`, so that no other byte of it is touched. */
export const inBody = ({ body, web }: Effect, change: (text: string) => string): string =>
  web?.binary ? Buffer.from(change(Buffer.from(body, "base64").toString("latin1")), "latin1").toString("base64") : change(body);

/** Everything of a request in which one of our ids could leave: its body, where on the website, and its headers. */
const onTheWire = ({ body, web }: Effect): string =>
  [web?.binary ? Buffer.from(body, "base64").toString("latin1") : body, web?.path ?? "", ...Object.values(web?.headers ?? {})].join(" ");

/** What leaves for the world: every made-up id the gateway wrote down, and whose true id is known, is replaced by
 *  the true one. Nothing else may change. */
export const forTheWorld = (ledger: Ledger, text: string): string => {
  let out = text;
  for (const { made, truth } of ledger.effects.values()) {
    if (!made || !truth) continue;
    for (let at = 0; at < made.length; at++) out = out.split(made[at]!).join(truth[at]!);
  }
  return out;
};

/** What the machine receives: every true id the gateway wrote down is mapped back to the made-up one it stands for,
 *  wherever it appears — an answer often names the id inside a longer string, such as an address — longest first, so
 *  an id that is part of a longer one is not missed. What replaces them can only be what the gateway itself made up:
 *  the machine never learns the difference. */
export const forTheMachine = (ledger: Ledger, text: string): string => {
  const both = [...ledger.effects.values()].flatMap(({ made, truth }) =>
    !made || !truth ? [] : made.flatMap((id, at) => (truth[at] ? [{ id, trueId: truth[at]! }] : [])));
  const longestFirst = [...both].sort((one, other) => other.trueId.length - one.trueId.length);
  let out = text;
  for (const { id, trueId } of longestFirst) out = out.split(trueId).join(id);
  return out;
};

/** A made-up id whose true one nobody knows yet, in what this effect would put on the wire: its body, or where on
 *  the website's path, or in a header of its own. Sending it would send the machine's fantasy. */
export const unreplaced = (ledger: Ledger, effect: Effect): string | undefined => {
  const unknown = [...ledger.effects.values()].flatMap(({ made, truth }) => (made && !truth ? made : []));
  if (unknown.length === 0) return undefined;
  const carrying = onTheWire(effect);
  return unknown.find((id) => carrying.includes(id));
};

/** Where the machine that asked went on with the guess: its own next segment after the save. A copy never does: it
 *  asks again, and waits for the true answer. Copies made further down this line believe the guess too. */
const wentOn = (ledger: Ledger, effect: Effect): Segment | undefined =>
  [...ledger.segments.values()].find(({ parent, machine }) => parent === effect.segment && machine === effect.machine);

/** The same for whoever asks it of many effects: it goes through the segments once, and not for each of them. A server that has
 *  been used for days has thousands of both, and the watcher asks 20 times a second. */
function allWentOn(ledger: Ledger): (effect: Effect) => Segment | undefined {
  const first = new Map<string, Segment>();
  for (const segment of ledger.segments.values()) {
    const from = `${segment.parent} ${segment.machine}`;
    if (!first.has(from)) first.set(from, segment);
  }
  return ({ segment, machine }) => first.get(`${segment} ${machine}`);
}

/** Whether the history up to `checkpoint` went on from this guess, and the machine that asked has not heard the truth. */
const onItsGuess = (ledger: Ledger, effect: Effect, checkpoint: string): boolean => {
  const line = effect.heard ? undefined : wentOn(ledger, effect);
  return line !== undefined && path(ledger, checkpoint).includes(line);
};

/** The effect to send next: the oldest approved one whose history has none on its way, refused, in doubt, or
 *  guessed wrong and not yet told to a program. A wrong guess stops the ones after it whatever its status, even a
 *  "200". Once a program has the true answer, it stops them no longer, even if it is a refusal: the program knows.
 *  What was asked for on the guess itself was approved on a false belief, and never leaves. A person's no was never sent,
 *  so it stops only that: its program may have given up long ago, and then nobody would ever be told.
 *  In a group, whatever it could be built on must be confirmed first, on whichever machine that is. */
export function nextToSend(ledger: Ledger): Effect | undefined {
  const stuck = (effect: Effect): boolean =>
    unreplaced(ledger, effect) !== undefined ||
    (memberOf(ledger, effect.segment) !== undefined && dependsOn(ledger, effect.segment).size > 0) ||
    effectsOn(ledger, effect.segment).some((before) => {
      // An at-once effect never holds one back, and none holds it back: it left the moment it was asked for,
      // and what became of it is a matter for the audit, not for the order of the commits.
      if (before.atOnce) return false;
      const { state, passed, verdict, told, refused } = before;
      if (state === "sending" || state === "unknown") return true;
      if (verdict !== "wrong") return state === "rejected" && !passed;
      if (!told && refused === undefined) return true;
      return onItsGuess(ledger, before, effect.segment);
    });
  return [...ledger.effects.values()].find((effect) => effect.state === "approved" && !effect.atOnce && !stuck(effect));
}

/** Where a machine of a group went on, or had gone on, from this guess. What spread from there is not made good by telling
 *  that one machine the truth: `heard` is only for one that was told before it could go on. */
const inGroupOn = (ledger: Ledger, effect: Effect): Segment | undefined => (memberOf(ledger, effect.segment) ? wentOn(ledger, effect) : undefined);

/** The first segments of the machines that are in a group. */
const members = (ledger: Ledger): Segment[] => [...ledger.segments.values()].filter(({ name }) => name !== undefined);

/** The first segment of the group's machine whose history `segment` is on, or nothing when it is in no group. */
const memberOf = (ledger: Ledger, segment: string): Segment | undefined => {
  const first = path(ledger, segment)[0]!;
  return first.name === undefined ? undefined : first;
};

/** Whether that machine was removed and a person said so. What it had saved can still be sent. */
const isGone = (ledger: Ledger, first: Segment, latest = allLatest(ledger)): boolean => latest.get(first.id)!.state === "gone";

/** The machine that has this name now. One that was removed has given it up. */
const named = (ledger: Ledger, name: string): Segment | undefined => {
  const all = members(ledger).filter((first) => first.name === name);
  return all.length ? all.find((first) => !isGone(ledger, first)) : undefined;
};

/** Where that machine stands, or stood last. It is never copied, so what it did last is where it is. */
const latestOf = (ledger: Ledger, first: string): Segment => allLatest(ledger).get(first)!;

/** By the first segment of each history, the last one that is on it, or on a branch of it. A parent is always older than its children. */
function allLatest(ledger: Ledger): Map<string, Segment> {
  const firstOf = new Map<string, string>(), latest = new Map<string, Segment>();
  for (const segment of ledger.segments.values()) {
    const first = segment.parent === null ? segment.id : firstOf.get(segment.parent)!;
    firstOf.set(segment.id, first);
    latest.set(first, segment);
  }
  return latest;
}

/** Where the one who said this stood. */
const saidIn = (ledger: Ledger, what: string): string => (ledger.messages.get(what) ?? ledger.replies.get(what))!.segment;

/** Every segment that `segment` could know something from: its own way, and the same for all that was heard there. */
function past(ledger: Ledger, segment: string): Set<string> {
  const found = new Set<string>();
  for (const todo = [segment]; todo.length; ) {
    const { id, parent, heard = [] } = segmentOf(ledger, todo.pop()!);
    if (found.has(id)) continue;
    found.add(id);
    if (parent !== null) todo.push(parent);
    todo.push(...heard.map((what) => saidIn(ledger, what)));
  }
  return found;
}

/** A guess that a machine went on with, and that may be wrong for all we know, or is. One is confirmed when the request
 *  went through as guessed, or when a person says that it needs no rewind. */
const isOpen = ({ guess, heard, state, verdict }: Effect): boolean => guess !== undefined && !heard && !(state === "sent" && verdict !== "wrong");

/** What follows from the whole ledger, each found out once and only when it is needed, for whoever looks at many machines. It is
 *  right only until the next event. */
interface Overall {
  /** Every guess that is not confirmed and that its machine went on with, and the segment in which it did. */
  open(): readonly (readonly [guess: string, line: string])[];
  fallen(): ReadonlySet<string>;
}
function overall(ledger: Ledger): Overall {
  let open: (readonly [string, string])[] | undefined, gone: Set<string> | undefined;
  return {
    open: () => {
      if (open) return open;
      const next = allWentOn(ledger);
      return (open = [...ledger.effects.values()].flatMap((effect) => {
        const line = isOpen(effect) ? next(effect) : undefined;
        return line ? [[effect.id, line.id] as const] : [];
      }));
    },
    fallen: () => (gone ??= fallen(ledger)),
  };
}

/** The guesses that what happens in `segment` could be built on, and that are not confirmed, whichever machine got them. */
export function dependsOn(ledger: Ledger, segment: string, { open } = overall(ledger)): Set<string> {
  const before = past(ledger, segment);
  return new Set(open().filter(([, line]) => before.has(line)).map(([guess]) => guess));
}

/** Every segment that is undone or must be: what went on from a wrong guess, what is below that, and whatever heard of one of these. */
function fallen(ledger: Ledger): Set<string> {
  const segments = [...ledger.segments.values()], next = allWentOn(ledger);
  const found = new Set(segments.filter(({ state }) => state === "void").map(({ id }) => id));
  for (const effect of ledger.effects.values()) {
    const line = effect.verdict === "wrong" && !effect.heard ? next(effect) : undefined;
    if (line) found.add(line.id);
  }
  // A segment can hear from one that is younger than itself, so one look from the oldest to the youngest is not enough.
  for (let before = -1; before !== found.size; ) {
    before = found.size;
    for (const { id, parent, heard } of segments)
      if ((parent !== null && found.has(parent)) || heard?.some((what) => found.has(saidIn(ledger, what)))) found.add(id);
  }
  return found;
}

/** What `machine` has yet to be given: every message for it, and every reply to one of its own, that it has not heard on the
 *  history it is on, and whose sender was not undone. Nobody has to ask for it again: it follows from the ledger.
 *  `now` can be given as it is. `withSave` brings a guess that the machine does not depend on yet, so it comes with a seal. */
export function toGive(ledger: Ledger, machine: string, all = overall(ledger)): { now: string[]; withSave: string[] } {
  const none = { now: [], withSave: [] };
  const open = ledger.open.get(machine);
  const first = open === undefined ? undefined : memberOf(ledger, open);
  if (open === undefined || !first || ledger.messages.size === 0) return none;
  const way = path(ledger, open);
  const on = new Set(way.map(({ id }) => id));
  const heard = new Set(way.flatMap((segment) => segment.heard ?? []));
  const unheard = [
    ...[...ledger.messages.values()].filter(({ to }) => to === first.id),
    ...[...ledger.replies.values()].filter(({ message }) => on.has(ledger.messages.get(message)!.segment)),
  ].filter(({ id }) => !heard.has(id));
  if (!unheard.length) return none;
  const gone = all.fallen();
  // It is about to go back, and will be given this after that.
  if (gone.has(open)) return none;
  const owed = unheard.filter(({ segment }) => !gone.has(segment));
  if (!owed.length) return none;
  const mine = dependsOn(ledger, open, all);
  const isNew = ({ segment }: { segment: string }): boolean => [...dependsOn(ledger, segment, all)].some((guess) => !mine.has(guess));
  return { now: owed.filter((each) => !isNew(each)).map(({ id }) => id), withSave: owed.filter(isNew).map(({ id }) => id) };
}

/** All that `machine` was given on the history it is on. A save can fall after we wrote that down and before the machine had
 *  it: put back, it lacks what the ledger says it heard. So it says what it has, and is given the rest again. */
export const heardOn = (ledger: Ledger, machine: string): string[] => path(ledger, openOf(ledger, machine).id).flatMap(({ heard }) => heard ?? []);

/** What `machine` said to one that was removed since, and that nobody will ever answer: all of it, or only what has one of these `keys`. A reply from before that is given as any other. */
export function unanswerable(ledger: Ledger, machine: string, keys?: ReadonlySet<string>): Message[] {
  const latest = allLatest(ledger);
  if (![...latest.values()].some(({ state }) => state === "gone")) return [];
  const on = new Set(path(ledger, openOf(ledger, machine).id).map(({ id }) => id));
  const mute = [...ledger.messages.values()].filter(({ key, segment, to }) => (keys === undefined || keys.has(key)) && on.has(segment) && latest.get(to)!.state === "gone");
  if (!mute.length) return [];
  const undone = fallen(ledger);
  const answered = new Set([...ledger.replies.values()].filter(({ segment }) => !undone.has(segment)).map(({ message }) => message));
  return mute.filter(({ id }) => !answered.has(id));
}

/** Machines to save: a program in it waits for a guess, or it is to hear something that brings one. */
export const toSave = (ledger: Ledger): string[] => {
  const all = overall(ledger);
  return [...new Set([
    ...[...ledger.effects.values()].filter((effect) => effect.guess !== undefined && truthOf(effect) === undefined && ledger.segments.get(effect.segment)!.state === "open").map(({ machine }) => machine),
    ...(ledger.messages.size ? [...ledger.open.keys()].filter((machine) => toGive(ledger, machine, all).withSave.length > 0) : []),
  ])];
};

/** Machines that took another's place and may not be ready: an undo was cut short after it made them, or still runs. Also one
 *  that was undone itself since then: the machine before it may still be there. */
export const toFinish = (ledger: Ledger): { machine: string; insteadOf: string }[] =>
  [...ledger.segments.values()].flatMap(({ machine, insteadOf, restored }) => (insteadOf !== undefined && !restored ? [{ machine, insteadOf }] : []));

/** A request that a person can say yes to, or has, and that waits for guesses of other machines. */
export interface Waits { readonly effect: string; readonly for: readonly { effect: string; name: string; machine: string; state: EffectState }[] }

/** What the requests on the way to `checkpoint` still wait for on other machines of the group: see `nextToSend`. */
export const waitsOn = (ledger: Ledger, checkpoint: string): Waits[] => {
  const mine = memberOf(ledger, checkpoint);
  if (!mine) return [];
  const all = overall(ledger);
  return effectsOn(ledger, checkpoint).filter(({ state }) => state === "held" || state === "approved").flatMap(({ id, segment }) => {
    const others = [...dependsOn(ledger, segment, all)].map((guess) => ledger.effects.get(guess)!).filter((guess) => memberOf(ledger, guess.segment) !== mine);
    return others.length ? [{ effect: id, for: others.map((guess) => ({ effect: guess.id, name: memberOf(ledger, guess.segment)!.name!, machine: guess.machine, state: guess.state })) }] : [];
  });
};

/** Each machine of the group, for a person who looks at all of them at once. `checkpoint`: its last save. `unsaved`: what it
 *  has asked for since then, which can be said yes to after another save. One that was removed is `gone`, and is here only while
 *  something that it had saved can still be sent: what it built on a wrong guess cannot, for it never goes back to ask again. */
export const groupNow = (ledger: Ledger): { name: string; machine: string; checkpoint?: string; unsaved: string[]; gone?: true }[] => {
  const latest = allLatest(ledger), held = [...ledger.effects.values()].filter((effect) => effect.state === "held");
  let undone: ReadonlySet<string> | undefined;
  return members(ledger).flatMap((first) => {
    const { id, machine, state } = latest.get(first.id)!;
    if (state === "gone") {
      const wrong = (undone ??= fallen(ledger));
      const last = path(ledger, id).findLast((segment) => segment.state === "sealed" && !wrong.has(segment.id))?.id;
      const open = last !== undefined && effectsOn(ledger, last).some((effect) => effect.state === "held" || effect.state === "approved");
      return open ? [{ name: first.name!, machine, checkpoint: last, unsaved: [], gone: true as const }] : [];
    }
    const save = path(ledger, id).findLast((segment) => segment.state === "sealed")?.id;
    const unsaved = state === "open" ? held.filter((effect) => effect.segment === id).map((effect) => effect.id) : [];
    return [{ name: first.name!, machine, ...(save === undefined ? {} : { checkpoint: save }), unsaved }];
  });
};

/** A wrong guess to put right: any one of `machines` goes back to `checkpoint`, and the undo of one gives up all. */
export interface Rewind { readonly effect: string; readonly checkpoint: string; readonly machines: readonly string[]; /** By a person's no. */ readonly refused?: true; /** What the others call it, in a group. */ readonly name?: string }

/** The wrong guesses that a machine still believes, or whose undo was cut short before another machine took its place.
 *  None is owed a place once another copy from there was committed: that one waited, and has the true answer.
 *  Of several in one checkpoint, one is named: a single rewind puts them all right. And of several on one line, only the
 *  first: that rewind gives up the others with all that was built on them. A person can say no to more than one.
 *  A machine of a group is named by itself, with the place that it goes back to: see `groupToRewind`. */
export function toRewind(ledger: Ledger): Rewind[] {
  const found = new Map<string, Rewind>();
  const lines = new Set<string>();
  const next = allWentOn(ledger), tree = allBelow(ledger);
  for (const effect of ledger.effects.values()) {
    if (effect.verdict !== "wrong" || effect.heard || found.has(effect.segment) || ledger.segments.get(effect.segment)!.state !== "sealed") continue;
    const line = memberOf(ledger, effect.segment) ? undefined : next(effect);
    if (!line) continue;
    const believers = tree.below(line).reverse();
    const from = ledger.segments.get(effect.segment)!;
    const committed = (): boolean => tree.below(from).some((segment) => segment !== from && segment.committed && segment.state !== "void");
    const owed = line.undone && !committed() && !tree.children(from.id).some(({ insteadOf }) => believers.some(({ machine }) => machine === insteadOf));
    const machines = [...new Set(believers.filter(({ state }) => state === "open" || owed).map(({ machine }) => machine))];
    if (!machines.length) continue;
    found.set(effect.segment, { effect: effect.id, checkpoint: effect.segment, machines, ...(effect.refused === undefined ? {} : { refused: true as const }) });
    lines.add(line.id);
  }
  return [...[...found.values()].filter(({ checkpoint }) => !path(ledger, checkpoint).some(({ id }) => lines.has(id))), ...groupToRewind(ledger)];
}

/** Each machine of a group that could have heard of a wrong guess, and the save from just before it first could. One that
 *  is down already, because its undo was cut short, is owed the machine that takes its place. */
function groupToRewind(ledger: Ledger): Rewind[] {
  const group = members(ledger);
  if (!group.length) return [];
  const gone = fallen(ledger), latestOn = allLatest(ledger), next = allWentOn(ledger);
  const wrong = [...ledger.effects.values()].filter(({ verdict }) => verdict === "wrong");
  return group.flatMap((first) => {
    const latest = latestOn.get(first.id)!;
    if (latest.state === "gone") return [];
    const from = path(ledger, latest.id).find(({ id, state }) => (latest.state === "void" ? state === "void" : gone.has(id)));
    if (!from) return [];
    // A machine is saved before it hears of a guess, so there is always a save to go back to.
    if (from.parent === null) throw new Error(`${first.name} heard of a wrong guess before it was ever saved`);
    const before = past(ledger, from.id);
    const why = wrong.find((effect) => before.has(next(effect)?.id ?? ""))!;
    return [{ effect: why.id, checkpoint: from.parent, machines: [latest.machine], name: first.name!, ...(why.refused === undefined ? {} : { refused: true as const }) }];
  });
}

/** What the agent of `checkpoint` asked at once, and how often, in all its copies and undone histories: all of it left. */
export function askedAtOnce(ledger: Ledger, checkpoint: string): Record<string, number> {
  const all: Record<string, number> = {};
  for (const id of below(ledger, [path(ledger, checkpoint)[0]!.id]))
    for (const [what, times] of Object.entries(ledger.segments.get(id)!.atOnce ?? {})) all[what] = (all[what] ?? 0) + times;
  return all;
}

/** Headers do not count: many programs put the time or a number of the attempt in one. */
export const sameRequest = (effect: Effect, { route, body, web }: { route: string; body: string; web?: Web }): boolean =>
  effect.route === route && effect.body === body && effect.web?.method === web?.method && effect.web?.path === web?.path;

/** The id a request was born with: its own, or the one it repeats, and the one that one repeated. A replay is the
 *  same request to the world: it must go out under the key it first went out with, the same on every try, so a
 *  receiver that dedupes by key catches the replay as we catch our own. */
export const bornAs = (ledger: Ledger, id: string): string => {
  const seen = new Set<string>([id]);
  for (;;) {
    const before = ledger.effects.get(id)?.repeats;
    if (before === undefined || seen.has(before)) return id;
    seen.add(before);
    id = before;
  }
};
const sizeOf = ({ key, body, web }: { key?: string; body: string; web?: Web }): number =>
  body.length + (key?.length ?? 0) + (web ? JSON.stringify(web).length : 0);

/** Characters of an answer to a message that is never too much. */
const SHORT = 1_000;

/** Refuses what would be more than one agent may ask for, say and answer over its whole history. */
const within = (ledger: Ledger, segment: string, more: { key?: string; body: string; web?: Web }): void => {
  const family = new Set(below(ledger, [path(ledger, segment)[0]!.id]));
  const all = [...ledger.effects.values(), ...ledger.messages.values(), ...[...ledger.replies.values()].map(({ segment, answer }) => ({ segment, body: answer }))].filter((each) => family.has(each.segment));
  if (all.length >= MOST.effects || all.reduce((sum, each) => sum + sizeOf(each), sizeOf(more)) > MOST.characters) throw new Refused("too-much", "this agent has asked for all it may");
};

/** All that this agent asked for, in all its copies and undone histories. */
const relativesOf = (ledger: Ledger, segment: string): Effect[] => {
  const family = new Set(below(ledger, [path(ledger, segment)[0]!.id]));
  return [...ledger.effects.values()].filter((effect) => family.has(effect.segment));
};

export function decide(ledger: Ledger, command: Command): Event | undefined {
  const id = (kind: string): string => `${kind}_${ledger.count + 1}`;
  switch (command.do) {
    case "begin":
      if (ledger.open.has(command.machine)) throw new Refused("wrong-state", `machine ${command.machine} already has a history`);
      if (command.name === undefined) return { is: "begun", segment: id("cp"), machine: command.machine };
      if (named(ledger, command.name)) throw new Refused("wrong-state", `there is a machine called ${command.name} already`);
      return { is: "begun", segment: id("cp"), machine: command.machine, name: command.name };

    case "ask": {
      const { machine, key, route, body, web } = command;
      const segment = openOf(ledger, machine);
      if (ledger.gated.has(machine)) throw new Refused("gate-closed", "a checkpoint is being taken, ask again");
      // Asked before on this same history: a retry whose answer was lost, perhaps in a capture. Not a new effect.
      const history = effectsOn(ledger, segment.id);
      const before = key === undefined ? undefined : history.find((effect) => effect.key === key);
      if (before) {
        if (!sameRequest(before, command)) throw new Refused("key-reused", `the key ${key} was used for another request`, before.id);
        // The same ask again: an answer that was lost, or a machine that went back and asks once more. Its
        // answer is served from what we kept, and a guessed one is a grant given out again — so each of these
        // is written down, and a grant that was given out `uses` times gives no more: the next ask is refused,
        // and what it held waits for a person. The count is on the disk, so no restart spends it anew.
        if (before.guess !== undefined && command.uses !== undefined && (before.served ?? 0) >= command.uses)
          throw new Refused("too-much", `the grant for the key ${key} was given out ${before.served} times and a grant may be used ${command.uses} times; what it held waits for a person`);
        return before.guess === undefined ? undefined : { is: "asked-again", effect: before.id };
      }
      const relatives = relativesOf(ledger, segment.id);
      within(ledger, segment.id, command);
      // A grant is asked again only so often: the same request under its key, whether an answer was lost or a
      // machine was put back and its relay asks once more. The key already made one replay one ask (above); this
      // caps how many asks the grant may be spent on. Past it, the next ask is refused, and what is held waits
      // for a person. Without a key there is no count: each ask is an effect of its own, as it always was.
      if (command.uses !== undefined && key !== undefined) {
        const spent = relatives.filter((each) => each.key === key && sameRequest(each, command)).length;
        if (spent >= command.uses)
          throw new Refused("too-much", `the key ${key} was asked for ${spent} times and a grant may be used ${command.uses} times; what is held waits for a person`);
      }
      const left = relatives.find((effect) => LEFT.has(effect.state) && sameRequest(effect, command) && segmentOf(ledger, effect.segment).state === "void");
      if (left && !command.repeat) throw new Refused("already-left", "the same request already left on a history that was undone", left.id);
      // Its machine may have gone back to before the no, or be a copy: then it cannot know, and we do.
      const noes = relatives.filter((effect) => effect.refused !== undefined && sameRequest(effect, command));
      const no = noes.find((effect) => effect.always) ?? noes.at(-1);
      const like = key === undefined ? history.find((effect) => effect.key === undefined && sameRequest(effect, command)) : undefined;
      // Only a program that waits for an answer can be told no. Of any other the reviewer sees that it was refused before.
      const known = no?.always && command.guess !== undefined ? no.refused : undefined;
      return {
        is: "asked", effect: id("eff"), machine, route, body,
        ...(key === undefined ? {} : { key }), ...(web ? { web } : {}),
        // Told no, it is never given the guess.
        ...(command.guess === undefined || known !== undefined ? {} : { guess: command.guess }),
        ...(command.equivalentStatuses === undefined || known !== undefined ? {} : { equivalentStatuses: command.equivalentStatuses }),
        ...(command.ignored === undefined || known !== undefined ? {} : { ignored: command.ignored }), ...(command.atOnce === undefined ? {} : { atOnce: true }),
        ...(like ? { like: like.id } : {}), ...(left ? { repeats: left.id } : {}),
        ...(no ? { no: no.id } : {}), ...(known === undefined ? {} : { refused: known }),
        ...(command.at === undefined ? {} : { at: command.at }), ...(command.ttl === undefined ? {} : { ttl: command.ttl }),
        ...(command.uses === undefined ? {} : { uses: command.uses }),
      };
    }

    case "ask-at-once": {
      // Also while its gate is closed: it is no effect, so a copy that asks it again does no harm.
      const segment = openOf(ledger, command.machine);
      const asked = Object.values(askedAtOnce(ledger, segment.id)).reduce((sum, times) => sum + times, 0);
      if (asked >= MOST.atOnce) throw new Refused("too-much", "this agent has asked for all it may");
      return { is: "asked-at-once", segment: segment.id, what: command.what };
    }

    case "post": {
      const { machine, key, body, web } = command;
      const segment = openOf(ledger, machine);
      if (!memberOf(ledger, segment.id)) throw new Refused("wrong-state", `machine ${machine} is in no group`);
      if (ledger.gated.has(machine)) throw new Refused("gate-closed", "a checkpoint is being taken, ask again");
      const on = new Set(path(ledger, segment.id).map((each) => each.id));
      const before = [...ledger.messages.values()].find((each) => each.key === key && on.has(each.segment));
      if (before) {
        // Asked again after its answer was lost, or by the machine that was put back while it waited for it.
        if (ledger.segments.get(before.to)!.name !== command.to || before.body !== body || before.web?.method !== web?.method || before.web?.path !== web?.path) throw new Refused("key-reused", `the key ${key} was used for another message`, before.id);
        return undefined;
      }
      const to = named(ledger, command.to)?.id;
      // One that was never started may still be: whoever asks for that one asks again.
      if (to === undefined && members(ledger).some(({ name }) => name === command.to)) throw new Refused("gone", `${command.to} was removed`);
      if (to === undefined) throw new Refused("not-found", `there is no machine called ${command.to}`);
      within(ledger, segment.id, command);
      return { is: "posted", message: id("msg"), machine, key, to, body, ...(web ? { web } : {}) };
    }
    case "reply": {
      const { machine, message, answer } = command;
      const segment = openOf(ledger, machine);
      if (ledger.gated.has(machine)) throw new Refused("gate-closed", "a checkpoint is being taken, ask again");
      if (!ledger.messages.has(message) || !heardOn(ledger, machine).includes(message)) throw new Refused("wrong-state", `machine ${machine} was not given ${message}`);
      const on = new Set(path(ledger, segment.id).map((each) => each.id));
      const before = [...ledger.replies.values()].find((each) => each.message === message && on.has(each.segment));
      if (before) {
        if (before.answer !== answer) throw new Refused("wrong-state", `${message} was answered already, in other words`);
        return undefined;
      }
      // A short one always goes through, such as one that says what went wrong: there is only one for each message, and the one
      // who waits for it would wait for ever.
      if (answer.length > SHORT) within(ledger, segment.id, { body: answer });
      return { is: "replied", reply: id("rep"), machine, message, answer };
    }
    case "give": {
      const { machine, what } = command;
      openOf(ledger, machine);
      if (ledger.gated.has(machine)) throw new Refused("gate-closed", "a checkpoint is being taken, ask again");
      const { now, withSave } = toGive(ledger, machine);
      if (withSave.includes(what)) throw new Refused("save-first", `${what} brings a guess that machine ${machine} does not depend on yet: it is given with the next save`);
      if (!now.includes(what)) throw new Refused("wrong-state", `${what} is not for machine ${machine}, was given already, or its sender was undone`);
      return { is: "given", machine, what };
    }

    case "close-gate":
      // Closed already, by a checkpoint that was cut short or still runs: the new ticket takes over from the old one.
      openOf(ledger, command.machine);
      if (command.yield && ledger.gated.has(command.machine)) throw new Refused("gate-closed", "another checkpoint of this machine is being taken");
      return { is: "gate-closed", machine: command.machine, ticket: id("gate") };
    case "open-gate":
      return ledger.gated.get(command.machine) === command.ticket ? { is: "gate-opened", machine: command.machine } : undefined;

    case "seal": {
      openOf(ledger, command.machine);
      // With the gate closed since before the capture, no effect can fall between the point and the seal.
      if (ledger.gated.get(command.machine) !== command.ticket) throw new Refused("gate-open", "the gate has not been closed since before this capture");
      // One step with the seal. Were there a moment between the two, the machine could tell others something in it, and they
      // would not know that they have to be saved first.
      const heard = toGive(ledger, command.machine).withSave;
      return { is: "sealed", machine: command.machine, point: command.point, next: id("cp"), ...(command.label ? { label: command.label } : {}), ...(heard.length ? { heard } : {}) };
    }

    case "bind": {
      if (segmentOf(ledger, command.checkpoint).state !== "sealed") throw new Refused("wrong-state", `${command.checkpoint} is not a checkpoint one can start from`);
      if (ledger.open.has(command.machine)) throw new Refused("wrong-state", `machine ${command.machine} already has a history`);
      const first = memberOf(ledger, command.checkpoint);
      if (first) {
        // Of two copies, nobody could say which one the others mean. So there is one, and it stands where the last one was undone to.
        const latest = latestOf(ledger, first.id);
        const undone = latest.state === "void" ? path(ledger, latest.id).find(({ state }) => state === "void") : undefined;
        if (undone === undefined || latest.machine !== command.insteadOf || undone.parent !== command.checkpoint)
          throw new Refused("wrong-state", `${first.name} is in a group, and is not copied: only one machine takes its place, after an undo, from where it was undone to`);
      }
      // A branch from before a commit would be a second history that can be committed. Only an undo, which says
      // what has left, may give up a committed one.
      if (committedAfter(ledger, command.checkpoint))
        throw new Refused("below-commit", `a later checkpoint than ${command.checkpoint} was committed: go back to this one with an undo`);
      // The bind is the fence against two copies of one checkpoint: the watcher and a person may race, and both
      // look before either has made its copy. Whoever binds second is told there is one already.
      if (command.insteadOf !== undefined) {
        // One undo gives up a whole line, copies that were made further down included, and one machine takes its place.
        const line = lineOf(ledger, command.insteadOf, command.checkpoint);
        const there = [...ledger.segments.values()].find(({ state, insteadOf, parent }) =>
          state !== "void" && insteadOf !== undefined &&
          (insteadOf === command.insteadOf || (line !== undefined && parent === command.checkpoint && lineOf(ledger, insteadOf, parent) === line)));
        if (there) throw new Refused("wrong-state", `a copy put back instead of ${command.insteadOf} runs already: ${there.machine} from ${there.id}`);
      }
      return { is: "bound", checkpoint: command.checkpoint, machine: command.machine, segment: id("cp"), ...(command.insteadOf === undefined ? {} : { insteadOf: command.insteadOf }) };
    }

    case "restored":
      return toFinish(ledger).some(({ machine }) => machine === command.machine) ? { is: "restored", machine: command.machine } : undefined;

    case "undo": {
      const way = path(ledger, openOf(ledger, command.machine).id);
      const at = way.findIndex((segment) => segment.id === command.checkpoint);
      if (at < 0 || way[at]!.state !== "sealed") throw new Refused("not-an-ancestor", `${command.checkpoint} is not an earlier checkpoint of machine ${command.machine}`);
      // What the others heard from it since then may be confirmed long ago, and then they have no save from before it.
      if (way[0]!.name !== undefined && !groupToRewind(ledger).some(({ machines, checkpoint }) => machines.includes(command.machine) && checkpoint === command.checkpoint))
        throw new Refused("wrong-state", `${way[0]!.name} is in a group, and goes back only when a guess was wrong. Say no to one of its requests instead`);
      return { is: "undone", machine: command.machine, checkpoint: command.checkpoint, void: below(ledger, [way[at + 1]!.id]) };
    }

    case "forget": {
      const first = memberOf(ledger, openOf(ledger, command.machine).id);
      if (!first) throw new Refused("wrong-state", `machine ${command.machine} is in no group, so nobody waits for it`);
      return { is: "forgotten", machine: command.machine };
    }

    case "commit": {
      if (segmentOf(ledger, command.checkpoint).state !== "sealed") throw new Refused("wrong-state", `${command.checkpoint} is not a checkpoint one can commit`);
      if (manifestOf(ledger, command.checkpoint) !== command.manifest) throw new Refused("manifest-changed", "what this commit releases is not what was reviewed");
      // A grant does not wait for ever. What sat held past its TTL is not released by this commit: the refusal
      // names the way out, and a person who means it says so with --even-expired. The gateway stamps the time on
      // every commit it is given; without it there is nothing to check, for the ledger keeps no clock.
      const late = command.at === undefined || command.even ? undefined
        : toRelease(ledger, command.checkpoint).find((effect) => effect.at !== undefined && command.at! - effect.at > (effect.ttl ?? GRANT.ttl * 1000));
      if (late)
        throw new Refused("expired",
          `the grant for ${late.id} has expired: it waited ${Math.max(1, Math.round((command.at! - late.at!) / 60_000))} minutes of the ${Math.round((late.ttl ?? GRANT.ttl * 1000) / 60_000)} minutes its route allows; \`undo refuse ${late.id} "the reason"\` says no, or commit again with --even-expired to send it anyway`);
      const first = memberOf(ledger, command.checkpoint);
      const so = first && isGone(ledger, first) ? "its machine was removed, so this can never be sent" : "its machine goes back first";
      // It would give up the other branches for one that is about to go back itself.
      const no = effectsOn(ledger, command.checkpoint).find((effect) => effect.refused !== undefined && onItsGuess(ledger, effect, command.checkpoint));
      if (no) throw new Refused("wrong-state", `a person said no to ${no.id}, and ${command.checkpoint} went on as if it had been done: ${so}`);
      if (first && fallen(ledger).has(command.checkpoint))
        throw new Refused("wrong-state", `${command.checkpoint} could be built on a guess that was wrong, perhaps of another machine: ${so}`);
      // One that got no guess could not be refused with the others: its program was told "held". The person must have seen that.
      const same = toRelease(ledger, command.checkpoint).find((effect) => relativesOf(ledger, effect.segment).some((each) => each.always && sameRequest(each, effect)));
      if (same) throw new Refused("wrong-state", `a person has said always no to what ${same.id} asks for: \`undo allow ${same.id}\` takes that back, or go back to a checkpoint before it`);
      // One history becomes real, so every branch that left it before this checkpoint is given up.
      const way = new Set(path(ledger, command.checkpoint).map((segment) => segment.id));
      const others = [...ledger.segments.values()].filter(
        ({ id, parent, state }) => state !== "void" && !way.has(id) && parent !== null && parent !== command.checkpoint && way.has(parent),
      );
      return { is: "committed", checkpoint: command.checkpoint, void: below(ledger, others.map((segment) => segment.id)) };
    }

    case "send": {
      const effect = effectOf(ledger, command.effect);
      // An at-once effect was approved when the person named its site: it needs no commit and keeps no order.
      if (effect.atOnce) {
        if (effect.state !== "approved") throw new Refused("wrong-state", `${effect.id} is ${effect.state}, not approved`);
      } else if (nextToSend(ledger)?.id !== effect.id) throw new Refused("wrong-state", `${effect.id} is ${effect.state} or not the next to send`);
      return { is: "sending", effect: effect.id };
    }
    case "retry": {
      const effect = effectOf(ledger, command.effect);
      if (effect.state !== "unknown" || segmentOf(ledger, effect.segment).state === "void") throw new Refused("wrong-state", `${effect.id} is ${effect.state} or undone`);
      return { is: "sending", effect: effect.id };
    }
    case "settle": {
      const effect = effectOf(ledger, command.effect);
      const byHand = effect.state === "unknown" && command.as !== "unknown";
      if (effect.state !== "sending" && !byHand) throw new Refused("wrong-state", `${effect.id} is ${effect.state}`);
      if (command.truth !== undefined && (effect.made === undefined || effect.made.length !== command.truth.length))
        throw new Refused("wrong-state", `the true ids do not sit in the same places as the ones made up for ${effect.id}`);
      const odd = command.truth?.find((id) => !canStandIn(id));
      if (odd !== undefined) throw new Refused("wrong-state", `${JSON.stringify(odd)} cannot take the place of an id we made up: it needs 8 or more letters, digits, or one of . _ ~ -`);
      return {
        is: "settled", effect: effect.id, as: command.as, answer: command.answer,
        // The program was told that it went through. A person who says that it did not says that the guess was wrong.
        ...(command.verdict !== undefined ? { verdict: command.verdict } : effect.guess !== undefined && command.as === "rejected" ? { verdict: "wrong" as const } : {}), ...(command.truth === undefined ? {} : { truth: command.truth }),
      };
    }
    case "pass": {
      const effect = effectOf(ledger, command.effect);
      if (effect.state !== "rejected" || effect.passed) throw new Refused("wrong-state", `${effect.id} is ${effect.state}, only a rejected effect can be passed over`);
      return { is: "passed", effect: effect.id };
    }
    case "refuse": {
      const effect = effectOf(ledger, command.effect);
      // A commit came first: exactly one of the two counts.
      if (effect.state !== "held") throw new Refused("wrong-state", `${effect.id} is ${effect.state}: only what is still held can be refused`);
      // Its program was told "held" and went on. Nobody would hear the no.
      if (effect.guess === undefined) throw new Refused("wrong-state", `the program that asked for ${effect.id} was not given a guess, and does not wait for an answer: go back to a checkpoint before it instead`);
      if (!command.always) return { is: "refused", effect: effect.id, reason: command.reason };
      // With `always`, the no is a revocation: it cancels the grant for EVERYONE who could still use it. Within
      // this agent's own copies and histories that was already so (docs/11: the ledger gives the same answer at
      // once to the very same request, whenever this agent asks it again). What it missed was the identical
      // request held on ANOTHER machine — in a group, a second machine that asked the same thing. Those are
      // refused here too, wherever they are held. What has no guess is not: its program was told "held" and
      // would never hear the no; a person puts that machine back instead.
      const also = command.always
        ? [...ledger.effects.values()].filter((each) => each !== effect && each.state === "held" && each.guess !== undefined && sameRequest(each, effect)).map((each) => each.id)
        : [];
      return { is: "refused", effect: effect.id, reason: command.reason, always: true, ...(also.length ? { also } : {}) };
    }
    case "allow": {
      const effect = effectOf(ledger, command.effect);
      const effects = relativesOf(ledger, effect.segment).filter((each) => each.always && sameRequest(each, effect)).map((each) => each.id);
      if (!effects.length) throw new Refused("wrong-state", `no person has said that ${effect.id} is always refused`);
      return { is: "allowed", effects };
    }
    case "told": {
      const effect = effectOf(ledger, command.effect);
      // It holds nothing else up, so there is nothing to clear. This would only keep its machine from going back.
      if (command.to === undefined && effect.refused !== undefined) throw new Refused("wrong-state", `a person said no to ${effect.id}: its machine goes back by itself, and its program hears it there`);
      // In a group others may have heard it from this machine by now. So it goes back first, as they do, and is told there.
      // One that was removed never goes back. Then a person can say so, for what it had asked for before that guess.
      const line = inGroupOn(ledger, effect);
      if (effect.verdict === "wrong" && !effect.heard && line && line.state !== "void" && !isGone(ledger, memberOf(ledger, line.id)!))
        throw new Refused("gate-closed", `others may believe the guess for ${effect.id} too: its machine goes back first, and is told then`);
      // Only a wrong guess is ever told twice. Said again, it is the same, unless it is now the machine that asked.
      const heard = (command.to === undefined || command.to === effect.machine) && !line;
      if (effect.verdict !== "wrong" || effect.heard || (effect.told && !heard)) return undefined;
      return { is: "told", effect: effect.id, ...(command.to === undefined ? {} : { to: command.to }) };
    }
    case "made": {
      const effect = effectOf(ledger, command.effect);
      if (effect.guess === undefined) throw new Refused("wrong-state", `no guess was served for ${effect.id}`);
      if (effect.made) throw new Refused("wrong-state", `the made-up ids for ${effect.id} were written down already`);
      if (effect.state !== "held") throw new Refused("wrong-state", `${effect.id} is ${effect.state}, not held`);
      for (const id of command.ids) if (!MADE_UP.test(id)) throw new Refused("wrong-state", `${id} does not look like an id we made up`);
      return { is: "made", effect: effect.id, ids: command.ids };
    }
    case "recover":
      return [...ledger.effects.values()].some((effect) => effect.state === "sending") ? { is: "recovered" } : undefined;
  }
}

/** One step: from here on it can never be sent, and whoever moves machines sees a wrong guess to put right. */
const sayNo = (effect: Effect, reason: string): void => {
  effect.state = "rejected";
  effect.verdict = "wrong";
  effect.refused = reason;
  effect.answer = `403 ${JSON.stringify({ error: "refused", message: "a person said no to this request, and it was not done; do not ask for it again", reason })}`;
};

export function evolve(ledger: Ledger, event: Event): void {
  ledger.count += 1;
  const start = (id: string, parent: string | null, machine: string, more: Pick<Segment, "name" | "heard"> = {}): void => {
    ledger.segments.set(id, { id, parent, machine, state: "open", ...more });
    ledger.open.set(machine, id);
  };
  const giveUp = (ids: string[]): void => {
    const gone = new Set(ids);
    for (const id of ids) {
      const segment = ledger.segments.get(id)!;
      if (segment.state === "open") {
        ledger.open.delete(segment.machine);
        ledger.gated.delete(segment.machine);
      }
      segment.state = "void";
    }
    for (const effect of ledger.effects.values())
      if (gone.has(effect.segment) && (effect.state === "held" || effect.state === "approved")) effect.state = "discarded";
  };
  /** A removed machine never goes back, so nothing else would give up what it had built on a wrong guess. */
  const giveUpRemoved = (): void => {
    const latest = allLatest(ledger);
    if (![...latest.values()].some(({ state }) => state === "gone")) return;
    const wrong = fallen(ledger);
    for (const effect of ledger.effects.values())
      if ((effect.state === "held" || effect.state === "approved") && wrong.has(effect.segment) && latest.get(path(ledger, effect.segment)[0]!.id)!.state === "gone") effect.state = "discarded";
  };
  switch (event.is) {
    case "begun":
      return start(event.segment, null, event.machine, event.name === undefined ? {} : { name: event.name });
    case "asked": {
      const { is: _, effect: id, refused, ...asked } = event;
      // An at-once effect is approved from the start: the person who named its site approved it, once for all.
      const effect: Effect = { id, segment: ledger.open.get(asked.machine)!, ...asked, state: asked.atOnce ? "approved" : "held" };
      // Its answer may be given out once: the guess, when the ask carries one. Every ask again under its key counts one more.
      if (asked.guess !== undefined) effect.served = 1;
      ledger.effects.set(id, effect);
      if (refused !== undefined) sayNo(effect, refused);
      return;
    }
    case "asked-again":
      // The same ask under its key, answered from what we keep. A guessed answer given out once more.
      const again = ledger.effects.get(event.effect)!;
      again.served = (again.served ?? 0) + 1;
      return;
    case "asked-at-once": {
      const segment = ledger.segments.get(event.segment)!;
      segment.atOnce = { ...segment.atOnce, [event.what]: (segment.atOnce?.[event.what] ?? 0) + 1 };
      return;
    }
    case "posted": {
      const { is: _, message: id, machine, ...said } = event;
      ledger.messages.set(id, { id, segment: ledger.open.get(machine)!, ...said });
      return;
    }
    case "replied": {
      const { is: _, reply: id, machine, ...said } = event;
      ledger.replies.set(id, { id, segment: ledger.open.get(machine)!, ...said });
      return;
    }
    case "given": {
      const segment = ledger.segments.get(ledger.open.get(event.machine)!)!;
      segment.heard = [...(segment.heard ?? []), event.what];
      return;
    }
    case "gate-closed":
      ledger.gated.set(event.machine, event.ticket);
      return;
    case "gate-opened":
      ledger.gated.delete(event.machine);
      return;
    case "sealed": {
      const segment = ledger.segments.get(ledger.open.get(event.machine)!)!;
      segment.state = "sealed";
      segment.point = event.point;
      if (event.label) segment.label = event.label;
      ledger.gated.delete(event.machine);
      return start(event.next, segment.id, event.machine, event.heard ? { heard: event.heard } : {});
    }
    case "bound":
      start(event.segment, event.checkpoint, event.machine);
      if (event.insteadOf !== undefined) ledger.segments.get(event.segment)!.insteadOf = event.insteadOf;
      return;
    case "restored":
      for (const segment of ledger.segments.values()) if (segment.machine === event.machine && segment.insteadOf !== undefined) segment.restored = true;
      return;
    case "undone": {
      const way = path(ledger, ledger.open.get(event.machine)!);
      way[way.findIndex(({ id }) => id === event.checkpoint) + 1]!.undone = true;
      return giveUp(event.void);
    }
    case "forgotten": {
      // What it had not saved cannot be reviewed any more, so it is never sent.
      const segment = ledger.segments.get(ledger.open.get(event.machine)!)!;
      segment.state = "gone";
      ledger.open.delete(event.machine);
      ledger.gated.delete(event.machine);
      for (const effect of ledger.effects.values()) if (effect.segment === segment.id && effect.state === "held") effect.state = "discarded";
      return giveUpRemoved();
    }
    case "committed":
      giveUp(event.void);
      for (const effect of toRelease(ledger, event.checkpoint)) effect.state = "approved";
      for (const segment of path(ledger, event.checkpoint)) segment.committed = true;
      return;
    case "sending":
      ledger.effects.get(event.effect)!.state = "sending";
      return;
    case "settled": {
      const effect = ledger.effects.get(event.effect)!;
      effect.state = event.as;
      effect.answer = event.answer;
      if (event.verdict !== undefined) effect.verdict = event.verdict;
      if (event.truth !== undefined) effect.truth = event.truth;
      return event.verdict === "wrong" ? giveUpRemoved() : undefined;
    }
    case "passed":
      ledger.effects.get(event.effect)!.passed = true;
      return;
    case "refused": {
      const effect = ledger.effects.get(event.effect)!;
      sayNo(effect, event.reason);
      delete effect.no; // this one the person refused themselves
      if (event.always) effect.always = true;
      for (const id of event.also ?? []) {
        const same = ledger.effects.get(id)!;
        sayNo(same, event.reason);
        same.no = effect.id;
      }
      return giveUpRemoved();
    }
    case "allowed":
      for (const id of event.effects) delete ledger.effects.get(id)!.always;
      return;
    case "told": {
      const effect = ledger.effects.get(event.effect)!;
      effect.told = true;
      if ((event.to === undefined || event.to === effect.machine) && !inGroupOn(ledger, effect)) effect.heard = true;
      return;
    }
    case "made":
      ledger.effects.get(event.effect)!.made = event.ids;
      return;
    case "recovered":
      // We stopped between saying "sending" and learning the outcome. Nobody can tell, so we say so.
      for (const effect of ledger.effects.values()) if (effect.state === "sending") effect.state = "unknown";
      return;
  }
}

/** What the undo of `machine` to `checkpoint` could not take back. Read from the ledger, so it can be asked again. */
export function leftBehind(ledger: Ledger, machine: string, checkpoint: string): Effect[] {
  const last = [...ledger.segments.values()].findLast((segment) => segment.machine === machine);
  if (last?.state !== "void") throw new Refused("wrong-state", `machine ${machine} was not undone`);
  const way = path(ledger, last.id);
  if (way.find((segment) => segment.state === "void")!.parent !== checkpoint) throw new Refused("wrong-state", `machine ${machine} was not undone to ${checkpoint}`);
  return effectsOn(ledger, last.id).filter((effect) => LEFT.has(effect.state) && segmentOf(ledger, effect.segment).state === "void");
}
