// Random histories against the ledger, with crashes, checked against an independent account of what is true.
//
// The world below keeps its own books and never reads the ledger's opinion: each guest remembers in "memory"
// what it asked for, a point copies that memory, and the receiver counts what actually arrived. The invariants
// compare the ledger with those books after every step.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Command, type Event, type Ledger, Refused, decide, effectsOn, empty, evolve, leftBehind, manifestOf, nextToSend, path } from "../src/ledger.ts";

/** A small seeded generator (mulberry32), so that a failing history can be run again from its seed. */
function dice(seed: number): (below: number) => number {
  return (below) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below);
  };
}

/** What a guest remembers of one request. No `id`: it has no answer yet and will ask again, with the same key. */
interface Asked {
  readonly key?: string;
  readonly body: string;
  readonly id?: string;
  /** Of an ordinary program, without a key; no two mean the same body. It waits for a gate to open, has yet to read its
   *  answer, has read it, or saw its connection break and may ask again. */
  readonly plain?: "waits" | "reads" | "told" | "broke";
}
interface Guest { readonly id: string; memory: Asked[] }
/** A fault put in on purpose: the checks must notice each of them. */
type Fault = "none" | "no-gate" | "send-before-write" | "undo-keeps-held" | "commit-keeps-branches" | "forget-what-left" | "half-read";

function history(seed: number, steps: number, fault: Fault): { refused: number; crashes: number; delivered: number } {
  const roll = dice(seed);
  let ledger: Ledger = empty();
  const disk: string[] = [];
  const tally = { refused: 0, crashes: 0, delivered: 0 };

  const guests = new Map<string, Guest>();
  const memoryAt = new Map<string, Asked[]>(); // by checkpoint
  const arrivals = new Map<string, number>(); // the receiver's own count, by effect
  const undone = new Set<string>(); // effects an undo said it discarded
  const doubt = new Set<string>(); // bodies whose program lost the answer when the gateway was killed
  const abandoned = new Set<string>(); // segments an undo gave up, saying what had left; a commit may not do so quietly
  let born = 0;

  const run = (command: Command): Event | undefined => {
    let event = decide(ledger, command);
    if (fault === "undo-keeps-held" && event?.is === "undone") event = { ...event, void: event.void.slice(1) };
    if (fault === "commit-keeps-branches" && event?.is === "committed") event = { ...event, void: [] };
    if (event?.is === "undone") for (const segment of event.void) abandoned.add(segment);
    if (event) {
      disk.push(JSON.stringify(event));
      evolve(ledger, event);
    }
    return event;
  };
  const attempt = (command: Command): Event | undefined => {
    try {
      return run(command);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      tally.refused += 1;
      return undefined;
    }
  };
  const pick = <Item>(items: Item[]): Item | undefined => items[roll(items.length)];
  const arrive = (id: string): void => void (arrivals.set(id, (arrivals.get(id) ?? 0) + 1), tally.delivered++);

  /** Moves the ordinary requests of a guest that are at `from` on to what `to` says. */
  const move = (guest: Guest, from: Asked["plain"], to: (asked: Asked) => Asked): void => void (guest.memory = guest.memory.map((asked) => (asked.plain === from ? to(asked) : asked)));
  /** The gateway takes an ordinary request, which it does only while the gate is open. */
  const take = (guest: Guest, asked: Asked): Asked => {
    const event = attempt({ do: "ask", machine: guest.id, route: "site", body: asked.body, repeat: true });
    return event?.is === "asked" ? { ...asked, id: event.effect, plain: "reads" } : { ...asked, plain: "broke" };
  };
  /** Those that waited are taken once the gate is open, or refused if the machine was undone. */
  const opened = (guest: Guest): void => {
    if (!ledger.gated.has(guest.id)) move(guest, "waits", (asked) => take(guest, asked));
  };

  /** The gateway's process ends here and starts again: only the disk is left. */
  const crash = (): void => {
    tally.crashes += 1;
    for (const guest of guests.values()) {
      move(guest, "waits", (asked) => ({ ...asked, plain: "broke" }));
      move(guest, "reads", (asked) => {
        if (roll(2)) return { ...asked, plain: "told" }; // the answer had arrived
        doubt.add(asked.body);
        const { id: _, ...unanswered } = asked;
        return { ...unanswered, plain: "broke" };
      });
    }
    ledger = empty();
    for (const row of disk) evolve(ledger, JSON.parse(row) as Event);
    run({ do: "recover" });
  };

  const ask = (guest: Guest, request: Asked): void => {
    // It is in the guest's memory before it is on the wire.
    if (!guest.memory.includes(request)) guest.memory = [...guest.memory, request];
    let event: Event | undefined;
    try {
      event = run({ do: "ask", machine: guest.id, route: "pay", key: request.key!, body: request.body });
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      tally.refused += 1;
      // Told that it already left: the guest gives this request up.
      if (error.code === "already-left") guest.memory = guest.memory.filter((asked) => asked !== request);
      return;
    }
    if (roll(5) === 0) return; // the answer is lost on its way
    const id = event?.is === "asked" ? event.effect : effectsOn(ledger, ledger.open.get(guest.id)!).find((effect) => effect.key === request.key)!.id;
    guest.memory = guest.memory.map((asked) => (asked === request ? { ...asked, id } : asked));
  };
  const something = (): Asked => ({ key: `k${roll(1e9)}`, body: `pay ${roll(40)}` });
  const start = (checkpoint: string | null): void => {
    const id = `mch_${++born}`;
    if (checkpoint === null) run({ do: "begin", machine: id });
    else if (!attempt({ do: "bind", checkpoint, machine: id })) return;
    const guest: Guest = { id, memory: checkpoint === null ? [] : memoryAt.get(checkpoint)! };
    // In a copy, every connection from before the checkpoint is dead.
    for (const at of ["waits", "reads"] as const) move(guest, at, ({ body }) => ({ body, plain: "broke" }));
    guests.set(id, guest);
  };
  start(null);

  const checkpoints = (): string[] => [...ledger.segments.values()].filter((segment) => segment.state === "sealed").map((segment) => segment.id);
  const UNDO = 3;
  const moves: (() => void)[] = [
    () => {
      const guest = pick([...guests.values()]);
      // A machine that was undone may still be running for a moment, and still asks. It must be refused.
      if (guest) ask(guest, (roll(2) && guest.memory.find((asked) => asked.id === undefined && !asked.plain)) || something());
    },
    () => {
      const guest = pick([...guests.values()]);
      if (!guest) return;
      if (roll(2)) return move(guest, "reads", (asked) => ({ ...asked, plain: "told" }));
      const again = guest.memory.find((asked) => asked.plain === "broke");
      const asked: Asked = { ...((roll(2) && again) || { body: `do ${roll(1e9)}` }), plain: "waits" };
      guest.memory = [...guest.memory.filter((each) => each !== again || again.body !== asked.body), asked];
      opened(guest);
    },
    () => {
      const guest = pick([...guests.values()].filter((each) => ledger.open.has(each.id)));
      if (!guest) return;
      const sealed = ledger.open.get(guest.id)!;
      const close = (): string => (run({ do: "close-gate", machine: guest.id }) as { ticket: string }).ticket;
      let ticket = fault === "no-gate" ? "" : close();
      const giveUp = (): void => (attempt({ do: "open-gate", machine: guest.id, ticket }), opened(guest));
      // The gateway says that the gate is closed once every answer is read, and gives up if that takes too long.
      if (fault !== "half-read" && guest.memory.some((asked) => asked.plain === "reads")) {
        if (roll(3) === 0) return giveUp();
        move(guest, "reads", (asked) => ({ ...asked, plain: "told" }));
      }
      if (roll(2)) guest.memory = [...guest.memory, { body: `do ${roll(1e9)}`, plain: "waits" }];
      if (roll(10) === 0) crash();
      const { memory } = guest;
      // The guest runs on while its point is made, and asks for something the point does not remember.
      if (roll(2) === 0) ask(guest, something());
      if (roll(8) === 0) return giveUp(); // the capture failed
      if (fault === "no-gate") ticket = close();
      if (fault === "none" && roll(8) === 0) {
        // Another checkpoint of the same machine came in between. This one's point is too old to be sealed.
        const other = close();
        if (roll(2)) attempt({ do: "open-gate", machine: guest.id, ticket: other });
        assert.throws(() => run({ do: "seal", machine: guest.id, ticket, point: "too old" }), Refused);
        return opened(guest);
      }
      run({ do: "seal", machine: guest.id, ticket, point: `pnt_${sealed}` });
      memoryAt.set(sealed, memory);
      opened(guest);
    },
    () => {
      const guest = pick([...guests.values()].filter((each) => ledger.open.has(each.id)));
      if (!guest) return;
      const way = path(ledger, ledger.open.get(guest.id)!).slice(0, -1);
      const target = pick(way);
      if (!target) return;
      const after = effectsOn(ledger, ledger.open.get(guest.id)!).filter((effect) => !effectsOn(ledger, target.id).includes(effect));
      run({ do: "undo", machine: guest.id, checkpoint: target.id });
      if (roll(4) === 0) crash(); // and the one who asked for the undo asks again what had left
      // With that fault the ledger notices by itself and refuses here. Go on without it: the checks must notice too.
      const told = (fault === "undo-keeps-held" ? after.filter((effect) => arrivals.has(effect.id)) : leftBehind(ledger, guest.id, target.id)).map((effect) => effect.id);
      if (fault === "forget-what-left") told.pop();
      for (const effect of after) {
        if (told.includes(effect.id)) continue;
        assert.ok(!arrivals.has(effect.id), `undo did not say that ${effect.id} had already left`);
        undone.add(effect.id);
      }
      start(target.id);
    },
    () => {
      const checkpoint = pick(checkpoints());
      if (checkpoint) start(checkpoint);
    },
    () => {
      const checkpoint = pick(checkpoints());
      if (checkpoint) attempt({ do: "commit", checkpoint, manifest: roll(10) === 0 ? "stale" : manifestOf(ledger, checkpoint) });
    },
    () => {
      const effect = nextToSend(ledger);
      if (!effect) return;
      if (fault === "send-before-write") {
        arrive(effect.id);
        if (roll(4) === 0) return crash();
        run({ do: "send", effect: effect.id });
      } else {
        run({ do: "send", effect: effect.id });
        if (roll(6) === 0) return crash(); // written down, not sent
        const goes = roll(6);
        if (goes > 0) arrive(effect.id);
        if (roll(6) === 0) return crash(); // sent, outcome not written down
        // While it is on its way, its history may be undone. The outcome is still written down.
        if (roll(6) === 0) moves[UNDO]!();
      }
      const got = arrivals.has(effect.id);
      attempt({ do: "settle", effect: effect.id, as: got ? (roll(5) ? "sent" : "unknown") : roll(2) ? "rejected" : "unknown", answer: "" });
    },
    () => {
      const unknown = [...ledger.effects.values()].find((effect) => effect.state === "unknown");
      if (unknown) attempt({ do: "settle", effect: unknown.id, as: arrivals.has(unknown.id) ? "sent" : "rejected", answer: "by hand" });
      const rejected = [...ledger.effects.values()].find((effect) => effect.state === "rejected" && !effect.passed);
      if (rejected && roll(2)) run({ do: "pass", effect: rejected.id });
    },
    crash,
  ];
  const often = [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 2, 2, 2, 3, 4, 5, 5, 6, 6, 6, 6, 7, 8];

  for (let step = 0; step < steps; step++) {
    moves[often[roll(often.length)]!]!();

    for (const effect of ledger.effects.values()) {
      const count = arrivals.get(effect.id) ?? 0;
      assert.ok(count <= 1, `${effect.id} arrived ${count} times`);
      if (effect.state === "held" || effect.state === "approved" || effect.state === "discarded")
        assert.equal(count, 0, `${effect.id} is ${effect.state}, and it arrived`);
      if (effect.state === "sent") assert.equal(count, 1, `${effect.id} is sent, and it never arrived`);
      assert.ok(!(undone.has(effect.id) && count > 0), `${effect.id} arrived after an undo discarded it`);
    }
    // Of any two histories that part, at most one was ever released after the parting, unless an undo gave it up.
    const real = [...ledger.effects.values()].filter(({ id, state }) => arrivals.has(id) || (state !== "held" && state !== "discarded")).map((effect) => effect.segment);
    const live = [...new Set(real)].filter((id) => !abandoned.has(id));
    for (const one of live) for (const other of live)
      assert.ok(path(ledger, one).some((s) => s.id === other) || path(ledger, other).some((s) => s.id === one), `${one} and ${other} are both committed`);
    // The cut: what the ledger holds up to a checkpoint is what the machine remembers there, no more and no less.
    for (const [checkpoint, memory] of memoryAt) {
      if (ledger.segments.get(checkpoint)!.state !== "sealed") continue;
      const known = new Set(memory.map((asked) => asked.key ?? asked.body));
      for (const effect of effectsOn(ledger, checkpoint)) assert.ok(known.has(effect.key ?? effect.body), `${effect.id} is before ${checkpoint}, whose machine never asked for it`);
      const held = new Set(effectsOn(ledger, checkpoint).map((effect) => effect.id));
      for (const { id } of memory) assert.ok(id === undefined || held.has(id), `${checkpoint}'s machine was told of ${id}, which is not before it`);
    }
  }
  // An ordinary program asks again when its connection breaks. That is held once on every history, copies and undos and
  // all, unless the gateway was killed before the program had its answer. Then the reviewer is told.
  for (const segment of ledger.segments.values()) {
    const seen = new Set<string>();
    for (const { id, key, body, like } of effectsOn(ledger, segment.id)) {
      if (key !== undefined) continue;
      assert.ok(!seen.has(body) || (doubt.has(body) && like !== undefined), `${id} was held twice, and nobody was told`);
      seen.add(body);
    }
  }
  // What was written is what is read back.
  const again = empty();
  for (const row of disk) evolve(again, JSON.parse(row) as Event);
  if (fault === "none") assert.deepEqual(again, ledger);
  return tally;
}

const HISTORIES = Number(process.env["HISTORIES"] ?? 2000);
const FIRST = Number(process.env["SEED"] ?? 1);

test(`${HISTORIES} random histories keep every promise`, () => {
  const total = { refused: 0, crashes: 0, delivered: 0 };
  for (let seed = FIRST; seed < FIRST + HISTORIES; seed++) {
    try {
      const { refused, crashes, delivered } = history(seed, 80, "none");
      total.refused += refused;
      total.crashes += crashes;
      total.delivered += delivered;
    } catch (error) {
      throw new Error(`SEED=${seed}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  }
  console.log(JSON.stringify({ histories: HISTORIES, first_seed: FIRST, ...total }));
  assert.ok(total.crashes > HISTORIES && total.delivered > HISTORIES, "the histories must do enough to mean something");
});

for (const fault of ["no-gate", "send-before-write", "undo-keeps-held", "commit-keeps-branches", "forget-what-left", "half-read"] as const) {
  test(`the checks notice a ledger with the fault ${fault}`, () => {
    let caught = 0;
    for (let seed = 1; seed <= 300; seed++) {
      try {
        history(seed, 80, fault);
      } catch (error) {
        if (error instanceof assert.AssertionError) caught += 1;
        else if (!(error instanceof Refused)) throw error;
      }
    }
    assert.ok(caught > 0, "300 histories went by and nothing was noticed");
  });
}
