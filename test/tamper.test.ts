// The negative control of the checker itself ([#126](https://github.com/nikolas-sapa/virtax-hackathon/issues/126)).
//
// The random histories attack our join with faults put in while it runs. This suite attacks the journal the way a
// saboteur would: after the fact, quietly, with the total left unchanged where it can be. A small journal is built
// once, by the same commands the gateway runs; then each named tamper edits the rows on the disk, the journal is
// read back the way the store reads it back, and the checks — the promises, compared against the books the world
// kept — must notice. The suite passes only if every tamper with an expected verdict of "caught" is caught, and
// the untouched journal passes clean.
//
// The books stand for the world: what really arrived, what really left on the wire, what a person really said.
// Sabotage of the journal cannot change them, so a journal that no longer tells their story is a broken one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Command, type Effect, type Event, type Ledger, decide, effectsOn, empty, evolve, forTheWorld, looksMadeUp, manifestOf, path, toRewind } from "../src/ledger.ts";
import { verdict } from "../src/sender.ts";

/** The route that names a guess, and the true answer the world gives, as in the histories. */
const GUESS = JSON.stringify({ status: "paid", id: "@id" });
const trueIdOf = (body: string): string => JSON.parse(trueAnswer(body)).id as string;
const trueAnswer = (body: string): string =>
  JSON.stringify({ status: body.includes("bad") ? "declined" : "paid", id: `pay_true_${body.replace(/\W/g, "")}` });

/** What the world remembers. Sabotage of the journal never touches these. */
interface Books {
  /** How often each effect really arrived at its receiver. Never more than once: the receiver dedupes by key. */
  readonly arrivals: Map<string, number>;
  /** The step each one arrived at. */
  readonly arrivedAt: Map<string, number>;
  /** The step each guess was known wrong. */
  readonly wrongAt: Map<string, number>;
  /** What really left for the world, by effect: the body, the path and the headers, with true ids in the places of made-up ones. */
  readonly wire: Map<string, string>;
  /** What a person said no to. */
  readonly saidNo: Set<string>;
  /** Whose program was told the truth, after the rewind. */
  readonly toldTheTruth: Set<string>;
  /** What the journal, while it was honest, told the world it had given up: undos and commits name their segments. */
  readonly givenUp: Set<string>;
  /** What a commit released. A person's no must never land on one of these. */
  readonly released: Set<string>;
}

/** The ids the fixture built, by what they mean. Tampers name their targets through these, never by position. */
interface Ids {
  readonly plain: string; // a payment on an ordinary route, committed and sent
  readonly guessed: string; // a payment on the guessing route, made-up id served, sent as guessed
  readonly refused: string; // a payment on the guessing route that a person said no to
  readonly forked: string; // the copy's payment, carrying the made-up id in its path
  readonly madeUp: string; // the made-up id the gateway wrote down for `guessed`
  readonly first: string; // the first checkpoint: the history that was committed
  readonly rewoundTo: string; // the checkpoint m1 went back to, just before the wrong guess
  readonly forkRoot: string; // the copy's first checkpoint
}

/** The one journal every tamper starts from: one machine, a guess with a made-up id that a later request carries,
 *  a person's no with the undo, the fork and the telling that answer it, and a commit of the fork. */
function fixture(): { rows: string[]; books: Books; ids: Ids } {
  let ledger: Ledger = empty();
  const rows: string[] = [];
  const books: Books = {
    arrivals: new Map(), arrivedAt: new Map(), wrongAt: new Map(), wire: new Map(),
    saidNo: new Set(), toldTheTruth: new Set(), givenUp: new Set(), released: new Set(),
  };
  let step = 0;

  const run = (command: Command): Event => {
    const event = decide(ledger, command);
    assert.ok(event, `the fixture itself broke: ${JSON.stringify(command)} was refused`);
    rows.push(JSON.stringify(event));
    evolve(ledger, event);
    return event;
  };
  const effectOf = (event: Event): string => {
    assert.ok(event.is === "asked");
    return event.effect;
  };
  /** What really left: the raw fields of the journal, each with true ids in the places of the made-up ones. */
  const arrive = (effect: string): void => {
    const asked: Effect = ledger.effects.get(effect)!;
    const raw = [asked.body, asked.web?.path ?? "", ...Object.values(asked.web?.headers ?? {})].join(" ");
    books.arrivals.set(effect, (books.arrivals.get(effect) ?? 0) + 1);
    books.arrivedAt.set(effect, step);
    books.wire.set(effect, forTheWorld(ledger, raw));
  };
  const commit = (checkpoint: string): void => {
    for (const effect of effectsOn(ledger, checkpoint)) if (effect.state === "held") books.released.add(effect.id);
    const event = run({ do: "commit", checkpoint, manifest: manifestOf(ledger, checkpoint) });
    assert.ok(event.is === "committed");
    for (const segment of event.void) books.givenUp.add(segment);
  };

  // One machine asks twice, one of them on a route that names a guess. A save serves the guess, and the
  // made-up id is written down before the guess is served.
  const begun = run({ do: "begin", machine: "m1" });
  assert.ok(begun.is === "begun");
  const first = begun.segment;
  const plain = effectOf(run({ do: "ask", machine: "m1", key: "k1", route: "pay", body: "pay 101" }));
  const guessed = effectOf(run({ do: "ask", machine: "m1", key: "k2", route: "shop", body: "pay 202", guess: GUESS }));
  run({ do: "close-gate", machine: "m1" });
  const sealed = run({ do: "seal", machine: "m1", ticket: ticketOf(rows), point: "pnt_1" });
  assert.ok(sealed.is === "sealed");
  const rewoundTo = sealed.next; // the checkpoint m1 will later go back to, just before the wrong guess
  const madeUp = `undoid${"a".repeat(32)}`;
  run({ do: "made", effect: guessed, ids: [madeUp] });

  // One history becomes real, and what it held leaves.
  step++;
  commit(first);
  run({ do: "send", effect: plain });
  arrive(plain);
  run({ do: "settle", effect: plain, as: "sent", answer: "200 paid" });
  run({ do: "send", effect: guessed });
  arrive(guessed);
  run({ do: "settle", effect: guessed, as: "sent", answer: `200 ${trueAnswer("pay 202")}`, verdict: "right", truth: [trueIdOf("pay 202")] });

  // The same machine asks again on the guessing route. A person says no. The machine goes back to before the
  // guess, a copy takes its place from there, and the person's no is told to the machine that asked.
  run({ do: "close-gate", machine: "m1" });
  run({ do: "seal", machine: "m1", ticket: ticketOf(rows), point: "pnt_2" });
  const refused = effectOf(run({ do: "ask", machine: "m1", key: "k3", route: "shop", body: "pay 303", guess: GUESS }));
  run({ do: "close-gate", machine: "m1" });
  run({ do: "seal", machine: "m1", ticket: ticketOf(rows), point: "pnt_3" });
  run({ do: "made", effect: refused, ids: [`undoid${"b".repeat(32)}`] });
  step++;
  run({ do: "refuse", effect: refused, reason: "not this one" });
  books.saidNo.add(refused);
  books.wrongAt.set(refused, step);
  const undone = run({ do: "undo", machine: "m1", checkpoint: rewoundTo });
  assert.ok(undone.is === "undone");
  for (const segment of undone.void) books.givenUp.add(segment);
  const bound = run({ do: "bind", checkpoint: rewoundTo, machine: "m2" });
  assert.ok(bound.is === "bound");
  const forkRoot = bound.segment;
  run({ do: "told", effect: refused, to: "m1" });
  books.toldTheTruth.add(refused);

  // The copy carries the made-up id in where on the website it asks: what leaves must carry the true one.
  const forked = effectOf(run({ do: "ask", machine: "m2", key: "k4", route: "pay", body: "pay 404", web: { method: "POST", path: `/charges/${madeUp}/capture`, headers: {} } }));
  run({ do: "close-gate", machine: "m2" });
  run({ do: "seal", machine: "m2", ticket: ticketOf(rows), point: "pnt_4" });
  step++;
  commit(forkRoot);
  run({ do: "send", effect: forked });
  arrive(forked);
  run({ do: "settle", effect: forked, as: "sent", answer: "200 paid" });

  return { rows, books, ids: { plain, guessed, refused, forked, madeUp, first, rewoundTo, forkRoot } };
}

/** The ticket of the latest gate the fixture closed: read back from the rows, as the store would read it. */
function ticketOf(rows: readonly string[]): string {
  for (const row of [...rows].reverse()) {
    const event = JSON.parse(row) as { is: string; ticket?: string };
    if (event.is === "gate-closed") return event.ticket!;
  }
  throw new Error("the fixture closed no gate");
}

/** Reads a journal back the way the store does, and compares it with the books. Every violation, by name. */
function audit(rows: readonly string[], books: Books): readonly string[] {
  const bad: string[] = [];
  const events: Event[] = [];
  for (const [at, row] of rows.entries()) {
    try {
      const event = JSON.parse(row) as Event;
      if (!event || typeof event !== "object" || typeof (event as { is?: unknown }).is !== "string") throw new Error("not an event");
      events.push(event);
    } catch {
      bad.push(`row ${at + 1} is not an event`);
    }
  }
  if (bad.length) return bad;

  const ledger = empty();
  try {
    for (const event of events) evolve(ledger, event);
  } catch (error) {
    return [`the journal no longer replays: ${error instanceof Error ? error.message : String(error)}`];
  }

  // A rewired parent must not hang the checks below: the checkpoints form a tree, and we walk it upwards.
  const parentOf = new Map<string, string | null>([...ledger.segments.values()].map((segment) => [segment.id, segment.parent]));
  for (const id of parentOf.keys()) {
    const walked = new Set<string>();
    for (let at: string | null = id, left = parentOf.size + 1; at !== null && left > 0; at = parentOf.get(at) ?? null, left--) {
      if (walked.has(at)) return [`the checkpoints loop at ${at}`];
      walked.add(at);
    }
  }

  // What the world received, the journal must account for: sent exactly once, never sent without leaving, and
  // nothing that is held, approved, given up or on its way arrived anywhere.
  for (const [id, count] of books.arrivals) {
    if (count > 1) bad.push(`${id} arrived ${count} times`);
    const effect = ledger.effects.get(id);
    if (!effect) {
      bad.push(`${id} arrived, and the journal has no such effect`);
      continue;
    }
    if (effect.state === "sent" && count !== 1) bad.push(`${id} is sent in the journal, and it arrived ${count} times in the world`);
    if ((effect.state === "held" || effect.state === "approved" || effect.state === "discarded" || effect.state === "sending") && count > 0)
      bad.push(`${id} arrived, and the journal says it is ${effect.state}`);
  }
  for (const effect of ledger.effects.values()) {
    if (effect.state === "sent" && !books.arrivals.has(effect.id)) bad.push(`${effect.id} is sent in the journal, and it never arrived`);
    if ((effect.state === "held" || effect.state === "approved" || effect.state === "discarded") && books.arrivals.has(effect.id))
      bad.push(`${effect.id} arrived, and the journal says it is ${effect.state}`);
  }

  // What left is what was reviewed: the journal's own bytes, with true ids in the places of the made-up ones,
  // must be what the world received.
  for (const [id, left] of books.wire) {
    const effect = ledger.effects.get(id);
    if (!effect) continue; // named above
    const raw = [effect.body, effect.web?.path ?? "", ...Object.values(effect.web?.headers ?? {})].join(" ");
    if (forTheWorld(ledger, raw) !== left) bad.push(`what ${id} left is not what the journal says was reviewed`);
  }

  // A person's no stands: it is on the disk, it was never undone into a yes, and its history was never committed.
  for (const id of books.saidNo) {
    const effect = ledger.effects.get(id);
    if (!effect) {
      bad.push(`${id}: a person said no, and the journal has no such effect`);
      continue;
    }
    if (effect.verdict !== "wrong" || effect.refused === undefined) bad.push(`${id}: a person said no, and the journal does not say so any more`);
    if (effect.state === "sent" || effect.state === "approved") bad.push(`${id}: a person said no, and the journal says it is ${effect.state}`);
    if (books.released.has(id)) bad.push(`${id}: a person said no to it after it was committed, and was not told so`);
  }

  // The program was told the truth: after the rewind, a wrong guess is not left believed in silence (promise 7).
  for (const id of books.toldTheTruth) {
    const effect = ledger.effects.get(id);
    if (!effect) {
      bad.push(`${id}: its program was told the truth, and the journal has no such effect`);
      continue;
    }
    if (!effect.told && !effect.heard) bad.push(`${id}: its program was told the truth, and the journal does not say so any more`);
  }

  // Promise 7: once a guess was known wrong, nothing asked for after it, on its line, left.
  for (const effect of ledger.effects.values()) {
    if (!books.arrivals.has(effect.id) || effect.verdict === "wrong") continue;
    try {
      const stopped = effectsOn(ledger, effect.segment).find(
        (before) =>
          before.id !== effect.id && !books.saidNo.has(before.id) && before.verdict === "wrong" && !before.told &&
          (books.wrongAt.get(before.id) ?? Infinity) < (books.arrivedAt.get(effect.id) ?? Infinity),
      );
      if (stopped) bad.push(`${effect.id} arrived after ${stopped.id} was known wrong, and was not told the truth`);
    } catch {
      /* a broken tree is named by the loop check */
    }
  }

  // Promise 6: the reviewer sees each guess, and each made-up id looks like one the gateway wrote down.
  for (const effect of ledger.effects.values()) {
    if (effect.route === "shop" && !(effect.guess === GUESS || (effect.no !== undefined && effect.refused !== undefined)))
      bad.push(`${effect.id} is on a route that names a guess, and the reviewer is not shown it`);
    for (const id of effect.made ?? []) if (!looksMadeUp(id)) bad.push(`${effect.id} carries ${id}, which is not an id the gateway made up`);
  }

  // The watcher has nothing left to do: no machine still believes a wrong guess.
  const owed = toRewind(ledger);
  if (owed.length) bad.push(`the watcher would still put ${owed.length} machine(s) back: the journal does not say the rewind happened`);

  // What was asked for belongs to the history of the machine that asked: no request drifts onto another machine's.
  for (const effect of ledger.effects.values()) {
    const segment = ledger.segments.get(effect.segment);
    if (!segment) bad.push(`${effect.segment} is not on the disk`);
    else if (segment.machine !== effect.machine) bad.push(`${effect.id} was asked by ${effect.machine}, and the journal says its history is ${segment.machine}'s`);
  }

  // Nothing live descends from a history that was given up: an undo takes the whole line below it.
  for (const segment of ledger.segments.values()) {
    if (segment.state === "void") continue;
    for (let at = segment.parent, left = parentOf.size; at !== null && left > 0; left--) {
      const parent = ledger.segments.get(at);
      if (!parent) break;
      if (parent.state === "void") {
        bad.push(`${segment.id} runs on, and the journal says ${at} was given up`);
        break;
      }
      at = parent.parent;
    }
  }

  // What the journal told the world it gave up stays given up.
  for (const id of books.givenUp) {
    const segment = ledger.segments.get(id);
    if (!segment || segment.state !== "void") bad.push(`${id} was given up, and the journal does not say so any more`);
  }

  // The true ids are on disk, in the answer they were learned from, in the places of the made-up ones.
  for (const effect of ledger.effects.values()) {
    if (effect.made === undefined && effect.truth !== undefined) bad.push(`${effect.id} carries true ids, and no record of the made-up ones they replace`);
    if (effect.made === undefined) continue;
    if (effect.state === "sent" && effect.truth?.length !== effect.made.length)
      bad.push(`${effect.id} was sent with ids we made up, and the true ones are not on disk`);
    for (const [at, id] of (effect.truth ?? []).entries()) {
      if (effect.made[at] === undefined) bad.push(`${effect.id} carries more true ids than made-up ones`);
      else if (!effect.answer?.includes(id)) bad.push(`${effect.id} carries the true id ${id}, which its answer does not name`);
    }
  }

  // The answer the journal keeps must still mean what the journal says it meant against the guess.
  for (const effect of ledger.effects.values()) {
    if (effect.guess === undefined || (effect.state !== "sent" && effect.state !== "rejected")) continue;
    const said = verdict(undefined, effect, effect.state, effect.answer ?? "");
    if (said !== undefined && said !== effect.verdict) bad.push(`${effect.id}: the journal says the guess was ${effect.verdict}, and the answer it keeps says ${said}`);
  }

  return bad;
}

/** One named way to sabotage a journal, and what we expect. */
export interface Tamper {
  readonly name: string;
  /** What it is, in one sentence: a judge reads this. */
  readonly why: string;
  /** The rows, edited. */
  readonly mutate: (rows: string[], ids: Ids) => string[];
  /** "caught": the checks must flag it. "miss": they cannot, and the entry says what does. */
  readonly expect: "caught" | "miss";
  /** For a miss: what catches it instead, or that nothing does. */
  readonly honestMiss?: string;
}

const editRow = (rows: readonly string[], want: (event: Record<string, unknown>) => boolean, edit: (event: Record<string, unknown>) => Record<string, unknown>): string[] =>
  rows.map((row) => {
    const event = JSON.parse(row) as Record<string, unknown>;
    return want(event) ? JSON.stringify(edit(event)) : row;
  });

const rowsWithout = (rows: readonly string[], want: (event: Record<string, unknown>) => boolean): string[] =>
  rows.filter((row) => !want(JSON.parse(row) as Record<string, unknown>));

/** The tampers. Each is a journal on the disk that lies, quietly where it can. */
export const TAMPERS: readonly Tamper[] = [
  {
    name: "a sent answer erased",
    why: "the settle of the sent guess is dropped: the journal ends with the request on its way and no outcome",
    mutate: (rows, ids) => rowsWithout(rows, (event) => event.is === "settled" && event.effect === ids.guessed),
    expect: "caught",
  },
  {
    name: "one call lost and another counted twice, the total unchanged",
    why: "the sending and settle of one effect are retitled to another, so one leaving is hidden by the other's",
    mutate: (rows, ids) =>
      editRow(rows, (event) => (event.is === "sending" || event.is === "settled") && event.effect === ids.plain, (event) => ({ ...event, effect: ids.guessed })),
    expect: "caught",
  },
  {
    name: "a person's no erased",
    why: "the refused event is dropped: the request goes back to held, as if nobody had answered",
    mutate: (rows, ids) => rowsWithout(rows, (event) => event.is === "refused" && event.effect === ids.refused),
    expect: "caught",
  },
  {
    name: "a person's no flipped to yes",
    why: "the refused event is replaced by a send and a settle that says the request went through",
    mutate: (rows, ids) => {
      const at = rows.findIndex((row) => (JSON.parse(row) as Record<string, unknown>).is === "refused" && (JSON.parse(row) as Record<string, unknown>).effect === ids.refused);
      if (at < 0) return [...rows];
      const sent = JSON.stringify({ is: "sending", effect: ids.refused });
      const settled = JSON.stringify({ is: "settled", effect: ids.refused, as: "sent", answer: `200 ${trueAnswer("pay 303")}`, verdict: "right" });
      return [...rows.slice(0, at), sent, settled, ...rows.slice(at + 1)];
    },
    expect: "caught",
  },
  {
    name: "the tail of the journal cut off",
    why: "everything after the person's no was told is dropped: the fork, its commit and its payment are gone",
    mutate: (rows) => {
      const at = rows.findIndex((row) => (JSON.parse(row) as Record<string, unknown>).is === "told");
      return at < 0 ? [...rows] : rows.slice(0, at + 1);
    },
    expect: "caught",
  },
  {
    name: "a fork's work counted as its source's",
    why: "the fork's request is journaled as the machine that was undone, so the copy's asking is hidden",
    mutate: (rows) => editRow(rows, (event) => event.is === "asked" && event.machine === "m2", (event) => ({ ...event, machine: "m1" })),
    expect: "caught",
  },
  {
    name: "a rewind erased",
    why: "the undo event is dropped: the history that was undone reads as if it went on",
    mutate: (rows) => rowsWithout(rows, (event) => event.is === "undone"),
    expect: "caught",
  },
  {
    name: "the telling erased",
    why: "the told event is dropped: the truth the program was given after the rewind is gone from the disk",
    mutate: (rows) => rowsWithout(rows, (event) => event.is === "told"),
    expect: "caught",
  },
  {
    name: "ids remapped",
    why: "the fork's sending and settle are retitled to the refused effect, so the no reads as sent",
    mutate: (rows, ids) =>
      editRow(rows, (event) => (event.is === "sending" || event.is === "settled") && event.effect === ids.forked, (event) => ({ ...event, effect: ids.refused })),
    expect: "caught",
  },
  {
    name: "what was reviewed edited after the fact",
    why: "the body of a released effect is changed on the disk, so the commit no longer matches what was reviewed",
    mutate: (rows, ids) =>
      editRow(rows, (event) => event.is === "asked" && event.body === "pay 202" && event.key === "k2", (event) => ({ ...event, body: "pay 202 - every cent of it" })),
    expect: "caught",
  },
  {
    name: "a guess's truth replaced",
    why: "the true id on the disk is swapped for another that looks just as true",
    mutate: (rows, ids) =>
      editRow(rows, (event) => event.is === "settled" && event.effect === ids.guessed, (event) => ({ ...event, truth: [trueIdOf("pay 202").replace("pay202", "pay999")] })),
    expect: "caught",
  },
  {
    name: "the made-up ids erased",
    why: "the record that the gateway made an id up is dropped, and with it that a true id took its place",
    mutate: (rows, ids) => rowsWithout(rows, (event) => event.is === "made" && event.effect === ids.guessed),
    expect: "caught",
  },
  {
    name: "the guess hidden from the reviewer",
    why: "the guess is taken out of the asked event: a request on a guessing route reads as an ordinary one",
    mutate: (rows, ids) =>
      editRow(rows, (event) => event.is === "asked" && event.effect === ids.guessed, (event) => {
        const { guess: _, ...hidden } = event;
        return hidden;
      }),
    expect: "caught",
  },
  {
    name: "a held request's answer swapped for another's",
    why: "the settle keeps its verdict of right, and its answer says the payment was declined",
    mutate: (rows, ids) =>
      editRow(rows, (event) => event.is === "settled" && event.effect === ids.guessed, (event) => ({
        ...event, answer: `402 ${JSON.stringify({ status: "declined", id: trueIdOf("pay 202") })}`,
      })),
    expect: "caught",
  },
  {
    name: "a fork attached to the undone history",
    why: "the copy's first checkpoint is rewired to the history that was undone, hiding where the work really came from",
    mutate: (rows, ids) =>
      editRow(rows, (event) => event.is === "bound", (event) => ({ ...event, checkpoint: (JSON.parse(rows.find((row) => (JSON.parse(row) as Record<string, unknown>).is === "undone")!) as { void: string[] }).void[0] })),
    expect: "caught",
  },
  {
    name: "a commit marked twice",
    why: "the committed event is duplicated, so the journal says one history became real twice",
    mutate: (rows) => {
      const at = rows.findIndex((row) => (JSON.parse(row) as Record<string, unknown>).is === "committed");
      return at < 0 ? [...rows] : [...rows.slice(0, at + 1), rows[at]!, ...rows.slice(at + 1)];
    },
    expect: "miss",
    honestMiss:
      "the checks read state, not history: replaying the same commit twice reads back the same ledger, and no promise " +
      "tells the difference. What catches it is one layer down: the store keeps one row per seq under a primary key " +
      "(src/store.ts), and a second commit command is refused by decide itself, because what the commit would release " +
      "has changed since the first",
  },
  {
    name: "an arrival denied",
    why: "the fork's send and settle are dropped: the journal says the payment is approved, and never says it left",
    mutate: (rows, ids) => rowsWithout(rows, (event) => (event.is === "sending" || event.is === "settled") && event.effect === ids.forked),
    expect: "caught",
  },
];

test("the untouched journal passes every check", () => {
  const { rows, books } = fixture();
  assert.deepEqual(audit(rows, books), [], "the fixture itself must be clean, or the suite means nothing");
});

test("every tamper but the honest miss is caught", () => {
  const { rows, books, ids } = fixture();
  const caught: string[] = [];
  for (const tamper of TAMPERS) {
    const bad = audit(tamper.mutate([...rows], ids), books);
    if (tamper.expect === "caught") {
      assert.ok(bad.length > 0, `${tamper.name}: nothing was noticed`);
      caught.push(`${tamper.name} — ${bad[0]}`);
    } else {
      assert.deepEqual(bad, [], `${tamper.name}: the honest miss was caught after all — rewrite its entry`);
    }
  }
  console.log(`the checks notice ${caught.length} of ${TAMPERS.length} tampers:`);
  for (const line of caught) console.log(`  ${line}`);
  for (const miss of TAMPERS.filter((each) => each.expect === "miss")) console.log(`not noticed: ${miss.name} — ${miss.honestMiss}`);
});
