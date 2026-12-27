// Random histories of several machines that talk to each other, with crashes, against an independent account of what is true.
//
// As in histories.test.ts, the world below never reads the ledger's opinion. Everything that a program remembers carries the
// guesses that it was really built on, and goes from machine to machine with what they say. The checks compare that with
// what the ledger lets leave, and with where it sends each machine back to.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Command, type Event, type Ledger, MOST, Refused, decide, dependsOn, effectsOn, empty, evolve, groupNow, heardOn, leftBehind, manifestOf, nextToSend, path, toGive, toRewind, toSave, truthOf, unanswerable } from "../src/ledger.ts";

function dice(seed: number): (below: number) => number {
  return (below) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below);
  };
}

/** Faults put in on purpose, and what the checks must say of each: the five ways in which the first design broke (docs/19), one
 *  that a review found, today's rule that only the machine that asked goes back, and a copy of a machine of the group. */
const FAULTS = {
  "given-after-the-seal": /before it was ever saved|further than to just before/,
  "own-line-only": /left, built on the guess/,
  "never-given-again": /took effect 0 times|waits for ever/,
  "sender-must-ask-again": /took effect 0 times/,
  "undo-by-hand": /before it was ever saved|nobody alive has said/,
  "written-during-a-save": /nobody alive has/,
  "one-machine-back": /still believes the guess/,
  "group-is-copied": /took effect|twice|waits for ever|nobody alive/,
} as const;
type Fault = "none" | keyof typeof FAULTS;

const NAMES = ["front", "warehouse", "books", "mail"];
const GUESS = JSON.stringify({ status: "paid" });

/** One thing that a program did or learned. `built`: the guesses that it was built on, by the ids of their requests. */
type Item = { readonly key: string; readonly built: ReadonlySet<string> } & (
  | { readonly did: "asked"; readonly guessed: boolean }
  | { readonly did: "called"; readonly to: number }
  /** `gone`: by the gateway, because the machine that was called has been removed. */
  | { readonly did: "hung-up" | "was-guessed" | "was-told" | "was-answered"; readonly gone?: true }
  /** `key` is the message's id here, as it is for the answer below. */
  | { readonly did: "was-called" | "answered" }
);
type Memory = readonly Item[];
interface Guest { readonly machine: string; memory: Memory }
/** Bytes on their way to one machine. They are lost when that machine is gone, or the gateway dies. */
interface Wire { readonly machine: string; readonly item: Item }

interface Tally { machines_back: number; together: number; saves: number; crashes: number; left: number; chains: number; removed: number }

function history(seed: number, steps: number, fault: Fault): Tally {
  const roll = dice(seed);
  const count = 3 + (seed % 2);
  let ledger: Ledger = empty();
  const disk: string[] = [];
  const tally: Tally = { machines_back: 0, together: 0, saves: 0, crashes: 0, left: 0, chains: 0, removed: 0 };

  const guests: (Guest | undefined)[] = [];
  const memoryAt = new Map<string, Memory>(); // by checkpoint
  /** Machines that somebody removed: what each remembered then, and the last of its history. */
  const removed: { number: number; memory: Memory; first: string; way: string[] }[] = [];
  /** Saves under way, by the number of the machine. The memory is what the point holds. */
  const saving = new Map<number, { ticket: string; memory: Memory }>();
  let wire: Wire[] = [];
  const builtOn = new Map<string, ReadonlySet<string>>(); // by effect, message or reply: what its program had been told
  /** What became of each guess, by the receiver's own books or by the person's word. */
  const outcome = new Map<string, "right" | "wrong">();
  /** Guesses that no program was ever given: the machine that asked got the true answer first. Nobody can have believed one. */
  const given = new Set<string>();
  const neverGiven = new Set<string>();
  const arrivals = new Map<string, number>();
  /** The guesses that a segment could have known of, kept by hand and not by the ledger's rules. */
  const couldKnow = new Map<string, Set<string>>();
  const postponed: { machine: string; what: string }[] = []; // for the fault that gives after the seal
  let born = 0;
  let done = false; // the programs begin nothing new

  const record = (event: Event): void => {
    disk.push(JSON.stringify(event));
    evolve(ledger, event);
  };
  const run = (command: Command): Event | undefined => {
    const event = decide(ledger, command);
    if (event) record(event);
    return event;
  };
  const attempt = (command: Command): Event | undefined => {
    try {
      return run(command);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return undefined;
    }
  };
  const knows = (memory: Memory): Set<string> => new Set(memory.flatMap(({ built }) => [...built]));
  const add = (guest: Guest, item: Item): void => void (guest.memory = [...guest.memory, item]);
  const has = (memory: Memory, did: Item["did"], key: string): boolean => memory.some((item) => item.did === did && item.key === key);
  const on = (machine: string, segment: string): boolean => path(ledger, ledger.open.get(machine)!).some(({ id }) => id === segment);

  /** By hand: whoever hears something could know all that its sender could have known when it said it. */
  const learn = (segment: string, guesses: Iterable<string>): void => {
    const known = couldKnow.get(segment) ?? new Set();
    for (const guess of guesses) known.add(guess);
    couldKnow.set(segment, known);
  };
  const saidWith = new Map<string, ReadonlySet<string>>();
  const give = (guest: Guest, what: string): void => {
    learn(ledger.open.get(guest.machine)!, saidWith.get(what)!);
    toWire(guest, what);
  };
  const toWire = (guest: Guest, what: string): void => {
    const reply = ledger.replies.get(what);
    const key = reply ? ledger.messages.get(reply.message)!.key : what;
    wire.push({ machine: guest.machine, item: { did: reply ? "was-answered" : "was-called", key, built: builtOn.get(what)! } });
  };

  const crash = (): void => {
    tally.crashes += 1;
    wire = [];
    ledger = empty();
    for (const row of disk) evolve(ledger, JSON.parse(row) as Event);
    attempt({ do: "recover" });
  };

  for (let number = 0; number < count; number++) {
    const machine = `mch_${++born}`;
    run({ do: "begin", machine, name: NAMES[number]! });
    couldKnow.set(ledger.open.get(machine)!, new Set());
    guests.push({ machine, memory: [] });
  }

  /** Puts `number` back to `checkpoint`, as the watcher does. It may be cut short after the first of its two steps. */
  const putBack = (number: number, checkpoint: string): void => {
    const last = [...ledger.segments.values()].findLast(({ id }) => path(ledger, id)[0]!.name === NAMES[number])!;
    const old = last.machine;
    if (ledger.open.has(old)) {
      const way = path(ledger, last.id);
      const first = way[way.findIndex(({ id }) => id === checkpoint) + 1]!;
      const wrong = (segment: string): string[] => [...couldKnow.get(segment)!].filter((guess) => outcome.get(guess) === "wrong" && !neverGiven.has(guess));
      if (fault === "none" || fault === "given-after-the-seal") {
        assert.ok(wrong(first.id).length > 0, `${NAMES[number]} goes back to ${checkpoint}, further than to just before it could have heard something wrong`);
        assert.deepEqual(wrong(checkpoint), [], `${NAMES[number]} goes back to ${checkpoint}, where it could have heard something wrong already`);
      }
      run({ do: "undo", machine: old, checkpoint });
      assert.deepEqual(leftBehind(ledger, old, checkpoint).map(({ id }) => id), [], "in a group, nothing that is undone has ever left");
      guests[number] = undefined;
      saving.delete(number);
      wire = wire.filter(({ machine }) => machine !== old);
      tally.machines_back += 1;
      if (!roll(5)) return void (roll(2) && crash());
    }
    const machine = `mch_${++born}`;
    run({ do: "bind", checkpoint, machine, insteadOf: old });
    learn(ledger.open.get(machine)!, couldKnow.get(checkpoint)!);
    guests[number] = { machine, memory: memoryAt.get(checkpoint)! };
    run({ do: "restored", machine });
  };

  /** What a person sees to after a machine was removed, and the start of another one under its name. */
  const afterRemoval = (): [kind: string, go: () => void][] => {
    const all: [string, () => void][] = [];
    guests.forEach((guest, number) => {
      if (!guest && removed.length && !groupNow(ledger).some(({ name, gone }) => name === NAMES[number] && !gone)) all.push(["another is started", () => {
        const machine = `mch_${++born}`;
        run({ do: "begin", machine, name: NAMES[number]! });
        couldKnow.set(ledger.open.get(machine)!, new Set());
        guests[number] = { machine, memory: [] };
      }]);
      if (!guest || done || roll(4) || fault !== "none") return;
      all.push(["is removed", () => {
        const { machine, memory } = guest;
        const way = path(ledger, ledger.open.get(machine)!).map(({ id }) => id);
        run({ do: "forget", machine });
        assert.throws(() => run({ do: "forget", machine }), Refused);
        removed.push({ number, memory, first: way[0]!, way });
        guests[number] = undefined;
        saving.delete(number);
        wire = wire.filter((each) => each.machine !== machine);
        tally.removed += 1;
      }]);
    });
    for (const { gone, checkpoint } of groupNow(ledger))
      if (gone && manifestOf(ledger, checkpoint!) !== "nothing") all.push(["commits what a removed one had saved", () => void run({ do: "commit", checkpoint: checkpoint!, manifest: manifestOf(ledger, checkpoint!) })]);
    for (const effect of ledger.effects.values())
      if (effect.verdict === "wrong" && !effect.told && effect.refused === undefined && removed.some(({ way }) => way.includes(effect.segment))) all.push(["a person says that nobody has to be told", () => void run({ do: "told", effect: effect.id })]);
    return all;
  };

  /** All that could happen now, each with the kind of thing that it is. */
  const possible = (): [kind: string, go: () => void][] => {
    const all = afterRemoval();
    const save = new Set(toSave(ledger));
    guests.forEach((guest, number) => {
      if (!guest) return;
      const { machine, memory } = guest;
      const open = ledger.open.get(machine)!;
      const gated = ledger.gated.has(machine);

      // --- the programs
      const built = (): Set<string> => knows(guest.memory);
      if (!done) {
        for (let to = 0; to < count; to++) all.push(["calls", () => add(guest, { did: "called", key: `k${roll(1e9)}`, to, built: built() })]);
        for (const guessed of [true, false]) all.push([guessed ? "asks for a guess" : "asks", () => add(guest, { did: "asked", key: `k${roll(1e9)}`, guessed, built: built() })]);
        for (const { did, key } of memory) if (did === "called" && !has(memory, "was-answered", key) && !has(memory, "hung-up", key)) all.push(["hangs up", () => add(guest, { did: "hung-up", key, built: new Set() })]);
      }
      for (const { did, key } of memory) if (did === "was-called" && !has(memory, "answered", key)) all.push(["answers", () => add(guest, { did: "answered", key, built: built() })]);

      // --- its relay and the gateway. During a save nothing of the machine is written down
      const writes = !gated || fault === "written-during-a-save";
      /** With that fault the ledger does not look at the gate. */
      const write = (command: Command): Event | undefined => {
        const ticket = fault === "written-during-a-save" ? ledger.gated.get(machine) : undefined;
        if (ticket !== undefined) ledger.gated.delete(machine);
        const event = run(command);
        if (ticket !== undefined) ledger.gated.set(machine, ticket);
        return event;
      };
      const effects = effectsOn(ledger, open);
      // A program may ask once more with its key, and the gateway would tell it the truth on the spot. If it may not yet, then
      // because its machine is about to go back: else the program would ask for ever.
      if (!done) for (const { did, key } of memory) {
        const effect = did === "was-guessed" || did === "was-told" ? effects.find((each) => each.key === key) : undefined;
        if (effect?.verdict === "wrong") all.push(["asks once more", () => {
          try {
            run({ do: "told", effect: effect.id, to: machine });
          } catch (error) {
            if (!(error instanceof Refused)) throw error;
            assert.ok(toRewind(ledger).some(({ machines }) => machines.includes(machine)), `${NAMES[number]} is told to ask again for ${effect.id}, for ever`);
          }
        }]);
      }
      if (writes) for (const item of memory) {
        const { did, key } = item;
        if (did === "asked" && !effects.some((effect) => effect.key === key)) all.push(["is held", () => {
          const event = write({ do: "ask", machine, key, route: item.guessed ? "bank" : "courier", body: key, ...(item.guessed ? { guess: GUESS } : {}) });
          builtOn.set((event as { effect: string }).effect, item.built);
        }]);
        if (did === "called" && !has(memory, "hung-up", key) && !has(memory, "was-answered", key) && ![...ledger.messages.values()].some((message) => message.key === key && on(machine, message.segment))) all.push(["is written down", () => {
          const there = guests[item.to] || !removed.some(({ number }) => number === item.to) || !groupNow(ledger).every(({ name, gone }) => name !== NAMES[item.to] || gone);
          if (!there) {
            assert.throws(() => run({ do: "post", machine, key, to: NAMES[item.to]!, body: key }), (error) => error instanceof Refused && error.code === "gone");
            return add(guest, { did: "was-answered", key, built: new Set(), gone: true });
          }
          const { message } = write({ do: "post", machine, key, to: NAMES[item.to]!, body: key }) as { message: string };
          builtOn.set(message, item.built);
          saidWith.set(message, new Set(couldKnow.get(open)));
        }]);
        if (did === "answered" && ![...ledger.replies.values()].some((reply) => reply.message === key && on(machine, reply.segment))) all.push(["is written down", () => {
          const { reply } = write({ do: "reply", machine, message: key, answer: "200 heard" }) as { reply: string };
          builtOn.set(reply, item.built);
          saidWith.set(reply, new Set(couldKnow.get(open)));
        }]);
      }
      for (const item of memory) {
        if (item.did !== "asked" || !item.guessed || has(memory, "was-guessed", item.key) || has(memory, "was-told", item.key)) continue;
        const effect = effects.find((each) => each.key === item.key);
        if (!effect) continue;
        if (truthOf(effect) !== undefined) all.push(["is told", () => {
          // Refused while this machine stands where it could have been given the guess: then it goes back first.
          if (effect.verdict === "wrong" && fault === "none") {
            const before = disk.length;
            try {
              run({ do: "told", effect: effect.id, to: machine });
            } catch (error) {
              if (error instanceof Refused && disk.length === before) return;
              throw error;
            }
          } else if (effect.verdict === "wrong") attempt({ do: "told", effect: effect.id, to: machine });
          if (!given.has(effect.id) && machine === effect.machine) neverGiven.add(effect.id);
          add(guest, { did: "was-told", key: item.key, built: new Set() });
        }]);
        else if (effect.machine === machine && ledger.segments.get(effect.segment)!.state === "sealed") all.push(["is guessed", () => {
          given.add(effect.id);
          add(guest, { did: "was-guessed", key: item.key, built: new Set([effect.id]) });
        }]);
      }

      for (const message of unanswerable(ledger, machine)) if (has(memory, "called", message.key) && !has(memory, "was-answered", message.key) && !has(memory, "hung-up", message.key)) all.push(["hears that nobody answers", () => {
        assert.ok(removed.some(({ first }) => first === message.to), `${message.id} is given up, and the machine it is for was not removed`);
        add(guest, { did: "was-answered", key: message.key, built: new Set(), gone: true });
      }]);

      // --- what it hears
      const { now, withSave } = toGive(ledger, machine);
      const asksAgain = (what: string): boolean => {
        // With that fault a message that has to be given a second time is, only if its sender's program still waits.
        if (fault !== "sender-must-ask-again") return true;
        const message = ledger.messages.get(what);
        if (!message || ![...ledger.segments.values()].some(({ heard }) => heard?.includes(what))) return true;
        return !guests.some((each) => each && has(each.memory, "hung-up", message.key));
      };
      if (!gated) for (const what of now) if (asksAgain(what)) all.push(["hears", () => {
        run({ do: "give", machine, what });
        give(guest, what);
      }]);
      if (fault !== "never-given-again") for (const what of heardOn(ledger, machine)) {
        const reply = ledger.replies.get(what);
        const [did, key] = reply ? ["was-answered" as const, ledger.messages.get(reply.message)!.key] : ["was-called" as const, what];
        if (!has(memory, did, key) && !wire.some((each) => each.machine === machine && each.item.did === did && each.item.key === key)) all.push(["hears again", () => toWire(guest, what)]);
      }

      // --- the watcher, and a person who saves so that there is something to commit
      const wanted = save.has(machine) || (effects.some((effect) => effect.segment === open && effect.state === "held") && (done || !roll(6)));
      const at = saving.get(number);
      // A gate that a killed watcher left closed is taken over by the next save, whether there is another reason for one or not.
      if (at === undefined && (wanted || gated)) all.push(["save begins", () => {
        const { ticket } = run({ do: "close-gate", machine }) as { ticket: string };
        saving.set(number, { ticket, memory: guest.memory });
      }]);
      if (at) all.push(["is saved", () => {
        saving.delete(number);
        if (!done && !roll(8)) return void (roll(2) ? run({ do: "open-gate", machine, ticket: at.ticket }) : crash()); // the capture failed, or its watcher was killed
        const event = decide(ledger, { do: "seal", machine, ticket: at.ticket, point: `pnt_${open}` }) as Event & { is: "sealed" };
        const { heard = [], ...rest } = event;
        record(fault === "given-after-the-seal" ? rest : event);
        tally.saves += 1;
        memoryAt.set(open, at.memory);
        const next = ledger.open.get(machine)!;
        learn(next, couldKnow.get(open)!);
        // From here on it could have been told each guess that it had asked for.
        learn(next, effectsOn(ledger, open).filter((effect) => effect.segment === open && effect.guess !== undefined && effect.machine === machine).map(({ id }) => id));
        if (fault === "given-after-the-seal") return void postponed.push(...heard.map((what) => ({ machine, what })));
        for (const what of heard) give(guest, what);
      }]);
    });
    for (const { machine, what } of postponed.splice(0)) {
      const guest = guests.find((each) => each?.machine === machine);
      if (!guest || heardOn(ledger, machine).includes(what)) continue;
      if (ledger.gated.has(machine)) postponed.push({ machine, what });
      else all.push(["hears", () => { record({ is: "given", machine, what }); give(guest, what); }]), postponed.push({ machine, what });
    }
    wire.forEach((each) => all.push(["arrives", () => {
      wire = wire.filter((other) => other !== each);
      const guest = guests.find((other) => other?.machine === each.machine);
      // The relay knows by its id what it has already.
      if (guest && !has(guest.memory, each.item.did, each.item.key)) add(guest, each.item);
    }]));

    // --- the watcher puts back
    const back = toRewind(ledger);
    for (const { machines, checkpoint } of back) all.push(["goes back", () => {
      const number = NAMES.indexOf(path(ledger, checkpoint)[0]!.name!);
      if (fault === "one-machine-back" && ledger.effects.get(back[0]!.effect)!.machine !== machines[0]) return;
      if (back.length > 1) tally.together += 1;
      putBack(number, checkpoint);
    }]);

    // --- a person
    guests.forEach((guest, number) => {
      if (!guest) return;
      const sealed = path(ledger, ledger.open.get(guest.machine)!).filter(({ state }) => state === "sealed");
      const last = sealed.at(-1);
      if (last && effectsOn(ledger, last.id).some(({ state }) => state === "held")) all.push(["commits", () => {
        const checkpoint = done ? last : sealed[roll(sealed.length)]!;
        attempt({ do: "commit", checkpoint: checkpoint.id, manifest: manifestOf(ledger, checkpoint.id) });
      }]);
      if (last && fault === "none" && !done) all.push(["is refused", () => {
        assert.throws(() => run({ do: "bind", checkpoint: last.id, machine: "mch_copy" }), Refused, "a machine of a group is not copied");
        const { checkpoint } = back.find(({ machines }) => machines.includes(guest.machine)) ?? {};
        for (const { id } of sealed) if (id !== checkpoint) assert.throws(() => run({ do: "undo", machine: guest.machine, checkpoint: id }), Refused, "nobody puts it back by hand");
      }]);
      if (last && fault === "undo-by-hand" && !back.length && !done) all.push(["goes back by hand", () => {
        const { id } = sealed[roll(sealed.length)]!;
        const first = path(ledger, ledger.open.get(guest.machine)!).find(({ parent }) => parent === id)!;
        const all = [...ledger.segments.values()].filter((segment) => path(ledger, segment.id).includes(first)).map((segment) => segment.id);
        if (effectsOn(ledger, ledger.open.get(guest.machine)!).some((effect) => all.includes(effect.segment) && effect.state !== "held")) return;
        const old = guest.machine;
        record({ is: "undone", machine: old, checkpoint: id, void: all });
        const machine = `mch_${++born}`;
        record({ is: "bound", checkpoint: id, machine, segment: `cp_${ledger.count + 1}`, insteadOf: old });
        learn(ledger.open.get(machine)!, couldKnow.get(id)!);
        guests[number] = { machine, memory: memoryAt.get(id)! };
        saving.delete(number);
      }]);
      if (last && fault === "group-is-copied" && !done) all.push(["is copied", () => {
        const machine = `mch_${++born}`;
        record({ is: "bound", checkpoint: last.id, machine, segment: `cp_${ledger.count + 1}` });
        learn(ledger.open.get(machine)!, couldKnow.get(last.id)!);
        guests.push({ machine, memory: memoryAt.get(last.id)! });
      }]);
    });
    for (const effect of ledger.effects.values()) {
      if (effect.state === "held" && effect.guess !== undefined && !done) all.push(["is refused by a person", () => {
        run({ do: "refuse", effect: effect.id, reason: "not this one" });
        outcome.set(effect.id, "wrong");
      }]);
      if (effect.verdict === "wrong" && !done) all.push(["a person says that it was told", () => void attempt({ do: "told", effect: effect.id })]);
      if (effect.state === "rejected" && effect.guess === undefined && !effect.passed) all.push(["is passed over", () => void run({ do: "pass", effect: effect.id })]);
      if (effect.state === "unknown") all.push(["is settled by hand", () => {
        const came = arrivals.has(effect.id);
        if (effect.guess !== undefined) outcome.set(effect.id, came ? "right" : "wrong");
        run({ do: "settle", effect: effect.id, as: came ? "sent" : "rejected", answer: came ? `200 ${GUESS}` : "402 {}" });
      }]);
    }

    // --- the world
    const next = nextToSend(ledger)
      // With that fault the sender looks only at the machine's own line.
      ?? (fault === "own-line-only" ? [...ledger.effects.values()].find((effect) => effect.state === "approved" && !effectsOn(ledger, effect.segment).some((before) => before !== effect && before.guess !== undefined && before.state !== "sent")) : undefined);
    if (next) all.push(["leaves", () => {
      if (fault === "own-line-only") record({ is: "sending", effect: next.id });
      else run({ do: "send", effect: next.id });
      if (!done && !roll(8)) return crash(); // written down, and not sent
      const wrong = next.guess !== undefined && !roll(3);
      if (!wrong) {
        // Promise 9, by what the program had really been told when it asked for this.
        for (const guess of builtOn.get(next.id)!) assert.equal(outcome.get(guess), "right", `${next.id} left, built on the guess ${guess}, which was ${outcome.get(guess) ?? "not confirmed"}`);
        arrivals.set(next.id, (arrivals.get(next.id) ?? 0) + 1);
        assert.equal(arrivals.get(next.id), 1, `${next.id} arrived twice`);
        tally.left += 1;
      }
      if (!done && !roll(8)) return crash(); // the outcome was not written down
      if (next.guess !== undefined) {
        outcome.set(next.id, wrong ? "wrong" : "right");
        run({ do: "settle", effect: next.id, as: wrong ? "rejected" : "sent", answer: wrong ? "402 {}" : `200 ${GUESS}`, verdict: wrong ? "wrong" : "right" });
      } else run({ do: "settle", effect: next.id, as: "sent", answer: "200 {}" });
    }]);
    if (!done) all.push(["crash", crash]);
    return all;
  };

  /** Whenever nobody has to go back, nobody believes anything wrong, or acted on what nobody alive has said. */
  const check = (): void => {
    if (fault !== "one-machine-back" && toRewind(ledger).length) return;
    // What a removed machine said stays said, but not what it had built on something wrong.
    const stillTrue = removed.map(({ memory }) => ({ memory: memory.filter(({ built }) => ![...built].some((guess) => outcome.get(guess) === "wrong")) }));
    for (const guest of guests) {
      if (!guest) continue;
      const number = guests.indexOf(guest);
      for (const guess of knows(guest.memory)) assert.notEqual(outcome.get(guess), "wrong", `${NAMES[number]} still believes the guess ${guess}, which was wrong`);
      const seen = new Set<string>();
      for (const { did, key } of guest.memory) {
        assert.ok(!seen.has(`${did} ${key}`), `${NAMES[number]} ${did} ${key} twice`);
        seen.add(`${did} ${key}`);
        if (did === "was-called") assert.ok([...guests, ...stillTrue].some((each) => each && has(each.memory, "called", ledger.messages.get(key)!.key)), `${NAMES[number]} acted on ${key}, which nobody alive has said`);
      }
    }
  };
  const step = (): boolean => {
    let all = possible();
    // Most of the time what has begun goes on, so that beliefs travel far before they are judged.
    if (roll(4)) {
      const goesOn = all.filter(([kind]) => !/^(calls|asks|asks for a guess|hangs up|is refused by a person|is refused|is removed|leaves|commits|crash|goes back by hand|is copied|asks once more|a person says that it was told)$/.test(kind));
      if (goesOn.length) all = goesOn;
    }
    if (!all.length) return false;
    // A kind first, so that a rare one is not drowned by the many of another.
    const kinds = [...new Set(all.map(([kind]) => kind))];
    const kind = kinds[roll(kinds.length)]!;
    if (kind === "crash" && roll(4)) return true;
    const same = all.filter((each) => each[0] === kind);
    same[roll(same.length)]![1]();
    check();
    return true;
  };

  for (let at = 0; at < steps; at++) step();
  tally.chains = Math.max(0, ...[...ledger.segments.values()].map(({ id }) => dependsOn(ledger, id).size));

  // The programs begin nothing new, and a person says yes to what is there. Then everything comes to rest.
  done = true;
  for (let left = 3000; possible().length; left--) {
    assert.ok(left > 0, "it never comes to rest");
    step();
  }
  guests.forEach((guest, number) => {
    assert.ok(guest, `${NAMES[number]} is down for ever`);
    const { memory, machine } = guest;
    for (const item of memory) {
      const { did, key } = item;
      if (did === "called") {
        const message = [...ledger.messages.values()].find((each) => each.key === key && on(machine, each.segment));
        const former = removed.find(({ first }) => first === message?.to);
        const heard = message ? (former ?? guests[item.to]!).memory.filter((each) => each.did === "was-called" && each.key === message.id).length : 0;
        const nobody = memory.some((each) => each.did === "was-answered" && each.key === key && each.gone);
        if (former || nobody) assert.ok(heard <= 1 && (former || !message), `what ${NAMES[number]} said with ${key} to one that was removed took effect ${heard} times`);
        else if (!has(memory, "hung-up", key) || message) assert.equal(heard, 1, `what ${NAMES[number]} said with ${key} took effect ${heard} times`);
        assert.ok(has(memory, "hung-up", key) || has(memory, "was-answered", key), `${NAMES[number]} waits for ever for the answer to ${key}`);
      }
      if (did === "asked" && item.guessed) assert.ok(has(memory, "was-guessed", key) || has(memory, "was-told", key), `${NAMES[number]} waits for ever for the answer to ${key}`);
      if (did === "asked") {
        const effect = effectsOn(ledger, ledger.open.get(machine)!).find((each) => each.key === key)!;
        assert.ok(effect.state === "sent" ? arrivals.get(effect.id) === 1 : effect.state === "rejected" && !arrivals.has(effect.id), `${effect.id} is ${effect.state} in the end, and arrived ${arrivals.get(effect.id) ?? 0} times`);
      }
    }
  });
  // What a removed machine had saved could still leave, unless it was built on something wrong. What it had not saved never did.
  for (const { memory, way } of removed) for (const { did, key } of memory) {
    const effect = did === "asked" ? [...ledger.effects.values()].find((each) => each.key === key && way.includes(each.segment)) : undefined;
    if (!effect) continue;
    const wrong = [...couldKnow.get(effect.segment)!].some((guess) => outcome.get(guess) === "wrong" && !neverGiven.has(guess));
    if (effect.segment === way.at(-1)) assert.ok((effect.state === "discarded" || effect.refused !== undefined) && !arrivals.has(effect.id), `${effect.id} was not saved, and is ${effect.state}`);
    else if (wrong) assert.ok((effect.state === "discarded" || effect.state === "rejected") && !arrivals.has(effect.id), `${effect.id} is ${effect.state}, and a removed machine had built it on something wrong`);
    else assert.ok(effect.state === "sent" ? arrivals.get(effect.id) === 1 : effect.state === "rejected" && !arrivals.has(effect.id), `${effect.id} of a removed machine is ${effect.state} in the end`);
  }
  // Whatever arrived was asked for by a program that still remembers it: nothing real came from a history that was undone.
  for (const id of arrivals.keys()) assert.ok([...guests, ...removed].some((guest) => guest && has(guest.memory, "asked", ledger.effects.get(id)!.key!)), `${id} arrived, and nobody alive has asked for it`);
  const again = empty();
  for (const row of disk) evolve(again, JSON.parse(row) as Event);
  assert.deepEqual(again, ledger, "what was written is what is read back");
  return tally;
}

/** Two machines of a group, and what a test needs to move them. */
function two() {
  const ledger = empty();
  const run = (command: Command): Event | undefined => {
    const event = decide(ledger, command);
    if (event) evolve(ledger, JSON.parse(JSON.stringify(event)) as Event);
    return event;
  };
  const refused = (command: Command, code: string): void => assert.throws(() => run(command), (error) => error instanceof Refused && error.code === code, `${command.do} is refused as ${code}`);
  const close = (machine: string): string => (run({ do: "close-gate", machine }) as { ticket: string }).ticket;
  const save = (machine: string): string => {
    const segment = ledger.open.get(machine)!;
    run({ do: "seal", machine, ticket: close(machine), point: `pnt_${segment}` });
    return segment;
  };
  const commit = (checkpoint: string): void => void run({ do: "commit", checkpoint, manifest: manifestOf(ledger, checkpoint) });
  const post = (machine: string, key: string, to: string): string => (run({ do: "post", machine, key, to, body: key }) as { message: string }).message;
  const ask = (machine: string, key: string, guess?: string): string => (run({ do: "ask", machine, key, route: "bank", body: key, ...(guess ? { guess } : {}) }) as { effect: string }).effect;
  run({ do: "begin", machine: "a", name: "front" });
  run({ do: "begin", machine: "b", name: "warehouse" });
  return { ledger, run, refused, close, save, commit, post, ask };
}

for (const how of ["the program asks once more", "a person says so"] as const) test(`a wrong guess that has spread is not settled when ${how}`, () => {
  const { ledger, run, refused, save, commit, post, ask } = two();
  const pay = ask("a", "pay", GUESS);
  commit(save("a"));
  const message = post("a", "packed?", "warehouse");
  save("b");
  const parcel = ask("b", "ship");
  commit(save("b"));
  assert.deepEqual([...dependsOn(ledger, ledger.effects.get(parcel)!.segment)], [pay]);
  run({ do: "send", effect: pay });
  assert.equal(nextToSend(ledger), undefined, "the parcel waits for the bank");
  run({ do: "settle", effect: pay, as: "unknown", answer: "" });
  assert.equal(nextToSend(ledger), undefined, "and while nobody knows");
  run({ do: "settle", effect: pay, as: "rejected", answer: "402 {}", verdict: "wrong" });

  const told: Command = how === "a person says so" ? { do: "told", effect: pay } : { do: "told", effect: pay, to: "a" };
  refused(told, "gate-closed");
  assert.deepEqual(toRewind(ledger).flatMap(({ machines }) => machines), ["a", "b"]);
  assert.equal(nextToSend(ledger), undefined, "the parcel does not leave");
  run({ do: "undo", machine: "a", checkpoint: toRewind(ledger)[0]!.checkpoint });
  run(how === "a person says so" ? { do: "told", effect: pay } : { do: "bind", checkpoint: ledger.effects.get(pay)!.segment, machine: "a2", insteadOf: "a" });
  assert.ok(toRewind(ledger).some(({ machines }) => machines.includes("b")), "the warehouse is still to go back");
  assert.equal(nextToSend(ledger), undefined, "and the parcel does not leave meanwhile");
  assert.ok(!toGive(ledger, "b").now.includes(message));
});

test("a program that heard the truth before its machine was saved can hear it again", () => {
  const { ledger, run, save, ask } = two();
  const pay = ask("a", "pay", GUESS);
  run({ do: "refuse", effect: pay, reason: "no" });
  run({ do: "told", effect: pay, to: "a" });
  save("a");
  assert.equal(run({ do: "told", effect: pay, to: "a" }), undefined);
  assert.deepEqual(toRewind(ledger), [], "it never believed the guess");
});

test("what a machine of a group may not do is refused", () => {
  const { ledger, run, refused, close, save, post } = two();
  const message = post("a", "k", "warehouse");
  assert.equal(run({ do: "post", machine: "a", key: "k", to: "warehouse", body: "k" }), undefined, "asked again, it is the same message");
  refused({ do: "post", machine: "a", key: "k", to: "warehouse", body: "something else" }, "key-reused");
  refused({ do: "post", machine: "a", key: "k", to: "front", body: "k" }, "key-reused");
  refused({ do: "post", machine: "a", key: "l", to: "nobody", body: "l" }, "not-found");
  refused({ do: "reply", machine: "b", message, answer: "200" }, "wrong-state");
  refused({ do: "begin", machine: "c", name: "front" }, "wrong-state");
  run({ do: "give", machine: "b", what: message });
  refused({ do: "give", machine: "b", what: message }, "wrong-state");
  for (const machine of ["a", "b"]) close(machine);
  refused({ do: "post", machine: "a", key: "m", to: "warehouse", body: "m" }, "gate-closed");
  refused({ do: "reply", machine: "b", message, answer: "200" }, "gate-closed");
  for (const machine of ["a", "b"]) save(machine);
  run({ do: "reply", machine: "b", message, answer: "200" });
  assert.equal(run({ do: "reply", machine: "b", message, answer: "200" }), undefined, "said again, it is the same reply");
  refused({ do: "reply", machine: "b", message, answer: "500" }, "wrong-state");
  refused({ do: "give", machine: "b", what: [...ledger.replies.keys()][0]! }, "wrong-state");
  run({ do: "begin", machine: "alone" });
  refused({ do: "post", machine: "alone", key: "k", to: "front", body: "k" }, "wrong-state");
  refused({ do: "post", machine: "a", key: "x", to: "warehouse", body: "x".repeat(MOST.characters) }, "too-much");
  run({ do: "post", machine: "a", key: "half", to: "warehouse", body: "x".repeat(MOST.characters / 2) });
  refused({ do: "post", machine: "a", key: "other half", to: "warehouse", body: "x".repeat(MOST.characters / 2) }, "too-much");
  const last = post("b", "to the one that has said all it may", "front");
  run({ do: "give", machine: "a", what: last });
  refused({ do: "reply", machine: "a", message: last, answer: "x".repeat(MOST.characters / 2) }, "too-much");
  assert.equal(run({ do: "reply", machine: "a", message: last, answer: "502" })?.is, "replied", "a short answer always goes through: somebody waits for it");
});

test("a machine that was removed leaves its group: what it had not saved is given up, and its name is free", () => {
  const { ledger, run, refused, save, commit, post, ask } = two();
  const early = ask("a", "early");
  const saved = save("a");
  const late = ask("a", "late");
  post("a", "are you there?", "warehouse");
  const waits = post("b", "and you?", "front");
  assert.deepEqual(groupNow(ledger).map(({ name, unsaved }) => [name, unsaved]), [["front", [late]], ["warehouse", []]]);

  run({ do: "close-gate", machine: "a" });
  run({ do: "forget", machine: "a" });
  assert.equal(ledger.gated.size, 0, "a save that was under way holds nothing up");
  for (const command of [{ do: "forget", machine: "a" }, { do: "ask", machine: "a", key: "x", route: "bank", body: "x" }, { do: "close-gate", machine: "a" }] as const) refused(command, "unknown-machine");
  refused({ do: "bind", checkpoint: saved, machine: "a2", insteadOf: "a" }, "wrong-state");
  assert.deepEqual([ledger.effects.get(early)!.state, ledger.effects.get(late)!.state], ["held", "discarded"]);
  assert.deepEqual(groupNow(ledger), [{ name: "front", machine: "a", checkpoint: saved, unsaved: [], gone: true }, { name: "warehouse", machine: "b", unsaved: [] }]);
  assert.deepEqual([toRewind(ledger), toSave(ledger)], [[], []], "nobody goes back for it");
  assert.equal(toGive(ledger, "b").now.length, 1, "what it said is still heard");

  // Who waits for it hears so, and who calls it now does too, until there is another.
  assert.deepEqual(unanswerable(ledger, "b").map(({ id }) => id), [waits]);
  assert.equal(run({ do: "post", machine: "b", key: "and you?", to: "front", body: "and you?" }), undefined);
  refused({ do: "post", machine: "b", key: "hello?", to: "front", body: "hello?" }, "gone");
  run({ do: "begin", machine: "c", name: "front" });
  const hello = post("b", "hello?", "front");
  assert.deepEqual(toGive(ledger, "c").now, [hello], "and not what the one before it was asked");
  assert.deepEqual(unanswerable(ledger, "b").map(({ id }) => id), [waits]);
  refused({ do: "begin", machine: "d", name: "front" }, "wrong-state");

  // A person can still say yes to what it had saved.
  commit(saved);
  assert.equal(nextToSend(ledger)?.id, early);
  run({ do: "send", effect: early });
  run({ do: "settle", effect: early, as: "sent", answer: "200 {}" });
  assert.deepEqual(groupNow(ledger).map(({ machine }) => machine), ["b", "c"]);

  run({ do: "begin", machine: "alone" });
  refused({ do: "forget", machine: "alone" }, "wrong-state");
});

test("what a removed machine had built on another's guess is given up when that was wrong, and the ledger says so", () => {
  for (const wrongFirst of [false, true]) {
    const { ledger, run, save, commit, post, ask } = two();
    const pay = ask("a", "pay", GUESS);
    commit(save("a"));
    post("a", "it is paid", "warehouse");
    save("b");
    const [approved, held] = [ask("b", "ship"), (commit(save("b")), ask("b", "write"))];
    save("b");
    const no = (): void => {
      run({ do: "send", effect: pay });
      run({ do: "settle", effect: pay, as: "rejected", answer: "402 {}", verdict: "wrong" });
    };
    if (wrongFirst) no();
    run({ do: "forget", machine: "b" });
    if (!wrongFirst) no();
    assert.deepEqual([approved, held].map((id) => ledger.effects.get(id)!.state), ["discarded", "discarded"]);
    assert.deepEqual(toRewind(ledger).map(({ machines }) => machines), [["a"]]);
  }
});

test("a removed machine's guess was wrong: whoever heard of it goes back, and it does not", () => {
  const { ledger, run, refused, save, commit, post, ask } = two();
  const before = ask("a", "before");
  const pay = ask("a", "pay", GUESS);
  const beside = ask("a", "beside");
  const saved = save("a");
  const after = ask("a", "after");
  const built = save("a");
  post("a", "it is paid", "warehouse");
  save("b");
  run({ do: "forget", machine: "a" });
  commit(saved);
  run({ do: "send", effect: before });
  run({ do: "settle", effect: before, as: "sent", answer: "200 {}" });
  run({ do: "send", effect: pay });
  run({ do: "settle", effect: pay, as: "rejected", answer: "402 {}", verdict: "wrong" });
  assert.deepEqual(toRewind(ledger).map(({ machines }) => machines), [["b"]]);
  assert.throws(() => commit(built), /its machine was removed, so this can never be sent/);
  assert.equal(nextToSend(ledger), undefined);
  run({ do: "told", effect: pay });
  assert.equal(nextToSend(ledger)?.id, beside, "a person says that nobody has to be told, and what was asked beside it goes on");
  assert.deepEqual(toRewind(ledger).map(({ machines }) => machines), [["b"]], "but who heard of it still goes back");
  run({ do: "send", effect: beside });
  run({ do: "settle", effect: beside, as: "sent", answer: "200 {}" });
  assert.equal(ledger.effects.get(after)!.state, "discarded", "and the ledger says so");
  assert.ok(!groupNow(ledger).some(({ gone }) => gone), "what was built on it can never be sent, and is not shown");
});

const HISTORIES = Number(process.env["HISTORIES"] ?? 1000);
const FIRST = Number(process.env["SEED"] ?? 1);

test(`${HISTORIES} random histories of a group keep every promise`, () => {
  const total: Tally = { machines_back: 0, together: 0, saves: 0, crashes: 0, left: 0, chains: 0, removed: 0 };
  for (let seed = FIRST; seed < FIRST + HISTORIES; seed++) {
    try {
      const tally = history(seed, 20 + (seed % 100), "none");
      for (const what of Object.keys(total) as (keyof Tally)[]) total[what] += tally[what];
    } catch (error) {
      throw new Error(`SEED=${seed}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  }
  console.log(JSON.stringify({ histories: HISTORIES, first_seed: FIRST, ...total }));
  assert.ok(total.machines_back > HISTORIES && total.together > HISTORIES / 4 && total.crashes > HISTORIES && total.left > HISTORIES && total.removed > HISTORIES / 4, "the histories must do enough to mean something");
});

for (const [fault, says] of Object.entries(FAULTS) as [keyof typeof FAULTS, RegExp][]) {
  test(`the checks notice a group with the fault ${fault}`, () => {
    const other = new Map<string, number>();
    for (let seed = 1; seed <= 2000; seed++) {
      try {
        history(seed, 20 + (seed % 100), fault);
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        if (says.test(error.message)) return;
        // Something else broke on the way: that does not show that this fault would be noticed for what it is.
        const what = error.message.split("\n")[0]!.replace(/\w*\d+/g, "_");
        other.set(what, (other.get(what) ?? 0) + 1);
      }
    }
    assert.fail(`2000 histories went by, and nobody said ${says}. What was said: ${JSON.stringify([...other])}`);
  });
}
