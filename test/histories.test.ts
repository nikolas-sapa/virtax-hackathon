// Random histories against the ledger, with crashes, checked against an independent account of what is true.
//
// The world below keeps its own books and never reads the ledger's opinion: each guest remembers in "memory"
// what it asked for, a point copies that memory, and the receiver counts what actually arrived. The invariants
// compare the ledger with those books after every step.
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Command, type Effect, type Event, type Ledger, type Web, Refused, decide, effectsOn, empty, evolve, forTheWorld, leftBehind, manifestOf, nextToSend, path, toRewind, truthOf, unreplaced } from "../src/ledger.ts";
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
  readonly route?: "pay" | "shop";
  readonly body: string;
  readonly id?: string;
  /** On the route that names a guess: what the program finally holds. It waits for the machine to be saved, is
   *  given the guess then, and after a wrong guess is told the truth instead. Without `said`, its relay still waits,
   *  and in a copy asks again. With a guess the program has gone on, in every copy too, and nobody asks again.
   *  `holds`: the id we made up that the program was given, and may use in what it asks for later. */
  readonly said?: "guess" | "truth";
  readonly holds?: string;
  /** Of an ordinary program, without a key; no two mean the same body. It waits for a gate to open, has yet to read its
   *  answer, has read it, or saw its connection break and may ask again. */
  readonly plain?: "waits" | "reads" | "told" | "broke";
  /** Where on the website this goes, when the program asked it as a website's call. */
  readonly web?: Web;
}
interface Guest { readonly id: string; memory: Asked[] }
/** A fault put in on purpose: the checks must notice each of them. */
type Fault = "none" | "no-gate" | "send-before-write" | "undo-keeps-held" | "commit-keeps-branches" | "forget-what-left" | "half-read"
  | "guess-unsaid" | "guess-unsaved" | "wrong-guess-kept" | "mapping-lost" | "made-up-sent" | "copy-keeps-guess" | "told-frees-all" | "no-unwritten" | "no-after-commit" | "always-forgotten" | "always-only-one";

/** The route that names a guess: a fixed answer, made by nobody, with a place for an id nobody can guess. The
 *  receiver declines what says bad. The true id is derived from the body, so it is the same on every look. */
const GUESS = JSON.stringify({ status: "paid", id: "@id" });
const trueAnswer = (body: string): string =>
  JSON.stringify({ status: body.includes("bad") ? "declined" : "paid", id: `pay_true_${body.replace(/\W/g, "")}` });

/** The fuzz world's own judge, written from the contract alone: the shop's right answer to a request that went
 *  through is `200` and a body with the same fields as the guess, where each place for an id it cannot guess
 *  (`"@id"`) holds a string. Nothing here is read from `src/sender.ts`: the accept/reject judgment must not be
 *  the code under test judging itself. When nobody can tell (unknown), nobody judges; a refusal is never what
 *  was guessed, whatever it says. */
const judged = (as: "sent" | "rejected" | "unknown", answer: string): "right" | "wrong" | undefined => {
  if (as === "unknown") return undefined;
  const says = /^(\d{3}) (.*)$/s.exec(answer);
  if (!says) return "wrong";
  const [code, body] = [says[1]!, says[2]!];
  if (code !== "200") return "wrong";
  const same = (one: unknown, other: unknown): boolean => {
    if (one === "@id") return typeof other === "string" && other.length > 0;
    if (one && other && typeof one === "object" && typeof other === "object" && !Array.isArray(one) === !Array.isArray(other))
      return Object.keys(one).length === Object.keys(other).length && Object.keys(one).every((name) => name in (other as object) && same((one as Record<string, unknown>)[name], (other as Record<string, unknown>)[name]));
    return one === other;
  };
  try {
    return same(JSON.parse(GUESS), JSON.parse(body)) ? "right" : "wrong";
  } catch {
    return "wrong";
  }
};

function history(seed: number, steps: number, fault: Fault): { refused: number; crashes: number; delivered: number; said_no: number; remembered: number } {
  const roll = dice(seed);
  let ledger: Ledger = empty();
  const disk: string[] = [];
  const tally = { refused: 0, crashes: 0, delivered: 0, said_no: 0, remembered: 0 };

  const guests = new Map<string, Guest>();
  const memoryAt = new Map<string, Asked[]>(); // by checkpoint
  const arrivals = new Map<string, number>(); // the receiver's own count, by effect
  const arrivedAt = new Map<string, number>(); // the step each request arrived at
  const wire = new Map<string, string>(); // what the world was asked, by effect: body, path and headers together
  const believed = new Map<string, string[]>(); // by effect: the keys of the guesses its program held when it asked
  const wrongAt = new Map<string, number>(); // the step each guess was known wrong
  const declined = new Set<string>(); // what the receiver said no to, so that nothing came of it
  const released = new Set<string>(); // what a commit let go, by the manifest that the person gave
  const saidNo = new Set<string>(); // what a person said no to
  const never = new Set<string>(); // what a person said no to always: the request itself, whoever asks it
  const undone = new Set<string>(); // effects an undo said it discarded
  const doubt = new Set<string>(); // bodies whose program lost the answer when the gateway was killed
  const abandoned = new Set<string>(); // segments an undo gave up, saying what had left; a commit may not do so quietly
  let born = 0;
  let now = 0; // the step being taken

  const record = (event: Event): void => {
    disk.push(JSON.stringify(event));
    evolve(ledger, event);
  };
  const run = (command: Command): Event | undefined => {
    let event = decide(ledger, command);
    if (fault === "undo-keeps-held" && event?.is === "undone") event = { ...event, void: event.void.slice(1) };
    if (fault === "commit-keeps-branches" && event?.is === "committed") event = { ...event, void: [] };
    if (fault === "always-forgotten" && event?.is === "refused") event = { is: "refused", effect: event.effect, reason: event.reason };
    if (fault === "always-only-one" && event?.is === "refused") event = { is: "refused", effect: event.effect, reason: event.reason, ...(event.always ? { always: true } : {}) };
    if (event?.is === "undone") for (const segment of event.void) abandoned.add(segment);
    if (command.do === "commit" && event) for (const [id] of command.manifest.matchAll(/eff_\d+/g)) {
      assert.ok(!saidNo.has(id), `${id} was committed after a person had said no to it`);
      const effect = ledger.effects.get(id)!;
      const built = effectsOn(ledger, effect.segment).find((before) => saidNo.has(before.id) && before.key !== undefined && believed.get(id)!.includes(before.key));
      assert.ok(built === undefined, `${id} was committed, and its program asked for it believing that ${built?.id} was done, which a person had refused`);
      released.add(id);
    }
    if (event) record(event);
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
  const arrive = (id: string): void => {
    arrivals.set(id, (arrivals.get(id) ?? 0) + 1);
    arrivedAt.set(id, now);
    tally.delivered++;
    assert.ok(!saidNo.has(id), `${id} left, and a person had said no to it`);
    // Promise 7, by the program's own memory: it asked for this believing a guess that is known to be wrong.
    for (const { key, id: guessed } of effectsOn(ledger, ledger.effects.get(id)!.segment))
      assert.ok(!(key && wrongAt.has(guessed) && believed.get(id)!.includes(key)), `${id} left, asked for on the wrong guess of ${guessed}`);
  };
  const beliefs = (guest: Guest): string[] => guest.memory.filter(({ said }) => said === "guess").map(({ key }) => key!);

  /** Moves the ordinary requests of a guest that are at `from` on to what `to` says. */
  const move = (guest: Guest, from: Asked["plain"], to: (asked: Asked) => Asked): void => void (guest.memory = guest.memory.map((asked) => (asked.plain === from ? to(asked) : asked)));
  /** The gateway takes an ordinary request, which it does only while the gate is open. */
  const take = (guest: Guest, asked: Asked): Asked => {
    const event = attempt({ do: "ask", machine: guest.id, route: "site", body: asked.body, repeat: true });
    if (event?.is === "asked") believed.set(event.effect, beliefs(guest));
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

  const same = ({ body, web }: { body: string; web?: Web }): string => JSON.stringify({ body, web });
  const ask = (guest: Guest, request: Asked): void => {
    // It is in the guest's memory before it is on the wire.
    if (!guest.memory.includes(request)) guest.memory = [...guest.memory, request];
    let event: Event | undefined;
    try {
      event = run({
        do: "ask", machine: guest.id, route: request.route!, key: request.key!, body: request.body,
        ...(request.web ? { web: request.web } : {}),
        ...(request.route === "shop" && fault !== "guess-unsaid" ? { guess: GUESS } : {}),
      });
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      tally.refused += 1;
      // Told that it already left: the guest gives this request up.
      if (error.code === "already-left") guest.memory = guest.memory.filter((asked) => asked !== request);
      return;
    }
    if (event?.is === "asked") believed.set(event.effect, beliefs(guest));
    const guessed = request.route === "shop" && event?.is === "asked" ? ledger.effects.get(event.effect)! : undefined;
    if (guessed && fault !== "guess-unsaid") {
      assert.equal(guessed.refused !== undefined, never.has(same(guessed)), `${guessed.id} is refused at once when a person has said always to the same request, and only then`);
      if (guessed.refused !== undefined) {
        saidNo.add(guessed.id);
        wrongAt.set(guessed.id, now);
        tally.remembered += 1;
        if (roll(5) === 0) return crash(); // written down, and the program has not heard it
        tellWaiting(guessed);
      }
    }
    // On a route that names a guess the program waits: it is told the guess when the machine is saved.
    if (event?.is !== "asked" || request.route === "shop") return;
    if (roll(5) === 0) return; // the answer is lost on its way
    const id = event?.is === "asked" ? event.effect : effectsOn(ledger, ledger.open.get(guest.id)!).find((effect) => effect.key === request.key)!.id;
    guest.memory = guest.memory.map((asked) => (asked === request ? { ...asked, id } : asked));
  };
  const something = (): { key: string; route: "pay" | "shop"; body: string } =>
    ({ key: `k${roll(1e9)}`, route: roll(2) ? "pay" : "shop", body: roll(4) === 0 ? `bad ${roll(40)}` : `pay ${roll(40)}` });
  /** With the fault, a true answer that a copy was given counts as given to the machine that went on with the guess. */
  const tell = (effect: string, to: string): void => void run({ do: "told", effect, ...(fault === "told-frees-all" ? {} : { to }) });
  const start = (checkpoint: string | null, insteadOf?: string): void => {
    const id = `mch_${++born}`;
    if (checkpoint === null) run({ do: "begin", machine: id });
    else if (!attempt({ do: "bind", checkpoint, machine: id, ...(insteadOf ? { insteadOf } : {}) })) return;
    const guest: Guest = { id, memory: checkpoint === null ? [] : memoryAt.get(checkpoint)! };
    // In a copy, every connection from before the checkpoint is dead.
    for (const at of ["waits", "reads"] as const) move(guest, at, ({ body }) => ({ body, plain: "broke" }));
    // The relay in the copy asks again, with the same key, for every request the machine was saved while it waited.
    // Its own connection to the gateway is the one that died; the program's connection to the relay stays.
    for (const waited of guest.memory) {
      if (waited.route !== "shop" || waited.said) continue;
      const effect = effectsOn(ledger, ledger.open.get(id)!).find((each) => each.key === waited.key);
      if (!effect || truthOf(effect) === undefined) continue; // still no answer: the relay asks again when there is one
      if (waited.id === undefined) attempt({ do: "ask", machine: id, key: waited.key!, route: waited.route, body: waited.body, guess: GUESS, repeat: true });
      if (effect.verdict === "wrong" && fault !== "wrong-guess-kept") tell(effect.id, id);
      if (fault !== "wrong-guess-kept") guest.memory = guest.memory.map((asked) => (asked === waited ? { ...asked, id: effect.id, said: "truth" } : asked));
    }
    guests.set(id, guest);
  };
  start(null);

  /** Every program still waiting for this answer is told the truth: the first answer it gets is the true one. One that
   *  was given the wrong guess is told only after the watcher has put its machine back. */
  const tellWaiting = (effect: Effect): void => {
    for (const guest of guests.values()) {
      if (!ledger.open.has(guest.id)) continue;
      for (const waited of guest.memory) {
        if (waited.route !== "shop" || waited.said || waited.key !== effect.key) continue;
        // Only the machine that holds this very effect is told: a program's answer comes from its own history,
        // never from another branch's effect that carries the same key. A key sat in a guest's memory before
        // its effect existed, and a fork carried it over: that guest is told when its own effect is settled.
        if (!effectsOn(ledger, ledger.open.get(guest.id)!).some((each) => each.id === effect.id)) continue;
        if (effect.verdict === "wrong" && fault !== "wrong-guess-kept") tell(effect.id, guest.id);
        guest.memory = guest.memory.map((asked) => (asked === waited ? { ...asked, id: effect.id, said: "truth" } : asked));
      }
    }
  };

  /** A person says no to one request, whatever has become of it meanwhile. It is their no or a commit, never both. */
  const sayNo = (): void => {
    const all = [...ledger.effects.values()].filter((effect) => effect.guess !== undefined);
    const effect = pick(roll(4) ? all.filter(({ state }) => state === "held") : all);
    if (!effect) return;
    const { id } = effect;
    if (roll(12) === 0 && never.has(same(effect))) {
      if (attempt({ do: "allow", effect: id })) never.delete(same(effect));
      return;
    }
    const always = roll(3) === 0;
    let event = attempt({ do: "refuse", effect: id, reason: "not this one", always });
    // With the fault a no is taken although a commit came first.
    if (fault === "no-after-commit" && effect.state === "approved") record((event = { is: "refused", effect: id, reason: "too late" }));
    if (!event) return;
    // With the fault it was only in the gateway's memory. Another event is on the disk, so that no id is given twice.
    if (fault === "no-unwritten") disk[disk.length - 1] = JSON.stringify({ is: "recovered" });
    assert.ok(!released.has(id), `a person said no to ${id} after it was committed, and was not told so`);
    const also = event.is === "refused" ? event.also ?? [] : [];
    for (const each of [id, ...also]) {
      saidNo.add(each);
      wrongAt.set(each, now);
    }
    if (always && fault !== "no-unwritten") never.add(same(effect));
    tally.said_no += 1;
    if (roll(5) === 0) return crash(); // written down, and no program has heard it
    for (const each of [id, ...also]) tellWaiting(ledger.effects.get(each)!);
  };

  /** The watcher: puts back every machine that still believes a wrong guess. It may be killed half-way. */
  const watch = (killed = false): void => {
    if (fault === "wrong-guess-kept") return;
    for (const { effect, checkpoint, machines } of toRewind(ledger)) {
      const asker = ledger.effects.get(effect)!.machine;
      if (fault === "copy-keeps-guess" && !machines.includes(asker)) continue;
      const machine = machines[0]!;
      const before = effectsOn(ledger, checkpoint).map(({ id, state }) => `${id} ${state}`);
      if (ledger.open.has(machine)) run({ do: "undo", machine, checkpoint });
      assert.deepEqual(effectsOn(ledger, checkpoint).map(({ id, state }) => `${id} ${state}`), before, "what was asked for before that moment stays as it was");
      if (killed) return crash();
      start(checkpoint, machine);
    }
  };

  const checkpoints = (): string[] => [...ledger.segments.values()].filter((segment) => segment.state === "sealed").map((segment) => segment.id);
  const UNDO = 3;
  const moves: (() => void)[] = [
    () => {
      const guest = pick([...guests.values()]);
      if (!guest) return;
      // A program that was given a made-up id uses it in what it asks for later, in the body or in the website's
      // path, and the true id must go out in its place.
      const holds = guest.memory.find((asked) => asked.holds !== undefined)?.holds;
      const fresh = never.size && roll(3) === 0
        // It asks for the very thing that a person has said always no to: it may have forgotten, or be a copy.
        ? { ...something(), route: "shop" as const, ...JSON.parse(pick([...never])!) as { body: string; web?: Web } }
        : holds !== undefined && roll(3) > 0
        ? { ...something(), web: { method: "POST", path: `/charges/${holds}/capture`, headers: {} } }
        : something();
      // A machine that was undone may still be running for a moment, and still asks. It must be refused.
      ask(guest, (roll(2) && guest.memory.find((asked) => asked.id === undefined && !asked.plain)) || fresh);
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
      if (roll(16) === 0) sayNo(); // to one that its program may still wait for
      if (roll(8) === 0) return giveUp(); // the capture failed
      if (fault === "no-gate") ticket = close();
      if (fault === "none" && roll(8) === 0) {
        // Another checkpoint of the same machine came in between. This one's point is too old to be sealed.
        const other = close();
        if (roll(2)) attempt({ do: "open-gate", machine: guest.id, ticket: other });
        assert.throws(() => run({ do: "seal", machine: guest.id, ticket, point: "too old" }), Refused);
        return opened(guest);
      }
      // With the fault the guess is served before the save is in the pool: no checkpoint exists, so there is
      // nothing to go back to when it turns out wrong. Everything else is as it is.
      if (fault !== "guess-unsaved") {
        run({ do: "seal", machine: guest.id, ticket, point: `pnt_${sealed}` });
        memoryAt.set(sealed, memory);
      }
      // The machine was saved while they waited: the programs are given the guess. Only those whose ask is on the
      // segment being sealed, for they are the ones that waited while it was open. A copy whose relay asks again
      // with the same key is held, and gets the true answer when it comes; it is never given the guess.
      // The snapshot above is what the machine remembered at the instant of the capture, before the guess was served.
      guest.memory = guest.memory.map((asked) => {
        if (asked.said !== undefined || asked.id !== undefined || asked.route !== "shop") return asked;
        const effect = effectsOn(ledger, sealed).find((each) => each.key === asked.key && each.segment === sealed);
        if (!effect) return asked;
        if (truthOf(effect) !== undefined) {
          // A person said no before it was saved, and the gateway died before it could say so. The relay asks again.
          if (fault !== "wrong-guess-kept") tell(effect.id, guest.id);
          return { ...asked, id: effect.id, said: "truth" };
        }
        // The ids we made up are written down before the guess is served, so a crash cannot lose what the machine
        // was given.
        const madeUp = `undoid${Array.from({ length: 32 }, () => "0123456789abcdef"[roll(16)]).join("")}`;
        run({ do: "made", effect: effect.id, ids: [madeUp] });
        return { ...asked, id: effect.id, said: "guess", holds: madeUp };
      });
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
        if (told.includes(effect.id) || declined.has(effect.id)) continue;
        assert.ok(!arrivals.has(effect.id), `undo did not say that ${effect.id} had already left`);
        undone.add(effect.id);
      }
      if (roll(8) === 0) return; // cut short: it may never be run again
      start(target.id, guest.id);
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
      const effect = nextToSend(ledger)
        // With the fault the sender pays no heed to a wrong guess that has not been told yet.
        ?? (fault === "wrong-guess-kept" ? [...ledger.effects.values()].find(({ state }) => state === "approved") : undefined)
        // With the fault the sender sends an effect that holds an id we made up whose true one nobody knows.
        ?? (fault === "made-up-sent" ? [...ledger.effects.values()].find((each) => each.state === "approved" && unreplaced(ledger, each) !== undefined) : undefined);
      if (!effect) return;
      if (fault === "send-before-write") {
        arrive(effect.id);
        if (roll(4) === 0) return crash();
        run({ do: "send", effect: effect.id });
      } else {
        if (fault === "wrong-guess-kept") record({ is: "sending", effect: effect.id }); // a ledger that would let it
        else run({ do: "send", effect: effect.id });
        if (roll(6) === 0) return crash(); // written down, not sent
        const goes = roll(6);
        if (goes > 0) arrive(effect.id);
        if (roll(6) === 0) return crash(); // sent, outcome not written down
        // While it is on its way, its history may be undone. The outcome is still written down.
        if (roll(6) === 0) moves[UNDO]!();
      }
      const got = arrivals.has(effect.id);
      // What leaves is what was reviewed, except that each listed made-up id is replaced by the true one
      // (promise 1), in the body, in the website's path, and in the headers of its own. With the fault, the
      // sender lets a made-up id leave as it is.
      const left = [effect.body, effect.web?.path ?? "", ...Object.values(effect.web?.headers ?? {})]
        .map((text) => (fault !== "made-up-sent" ? forTheWorld(ledger, text) : text))
        .join(" ");
      if (got) wire.set(effect.id, left);
      if (effect.guess !== undefined) {
        // The receiver always answers when it got the request, and the answer is compared with the guess the way
        // the sender compares it: the true ids mapped back to the made-up ones.
        // Some say no with a status of their own, as payment companies do, and others in a "200".
        const as = !got ? "unknown" : /bad .*[13579]$/.test(effect.body) ? "rejected" : "sent";
        if (as === "rejected") declined.add(effect.id);
        const answer = got ? `${as === "sent" ? 200 : 402} ${trueAnswer(effect.body)}` : "";
        const said = judged(as, answer);
        // The true ids, in the same places as the made-up ones, written in the same durable step as the settle.
        const trueId = as === "sent" ? (JSON.parse(trueAnswer(effect.body)).id as string) : undefined;
        const truth = as === "sent" && effect.made && fault !== "mapping-lost" ? [trueId!] : undefined;
        const made = effect.made;
        attempt({
          do: "settle", effect: effect.id, as, answer,
          ...(said === undefined ? {} : { verdict: said }),
          ...(truth && made && made.length === truth.length ? { truth } : {}),
        });
        if (said === "wrong") wrongAt.set(effect.id, now);
        if (got) tellWaiting(effect);
        return;
      }
      attempt({ do: "settle", effect: effect.id, as: got ? (roll(5) ? "sent" : "unknown") : roll(2) ? "rejected" : "unknown", answer: "" });
    },
    () => {
      const unknown = [...ledger.effects.values()].find((effect) => effect.state === "unknown");
      if (unknown) {
        // A person settles by hand, and looks the true answer up: for a guess, the true ids are learned here too.
        const answer = unknown.guess !== undefined ? `200 ${trueAnswer(unknown.body)}` : "by hand";
        const trueId = unknown.guess !== undefined ? (JSON.parse(trueAnswer(unknown.body)).id as string) : undefined;
        const truth = unknown.guess !== undefined && unknown.made && trueId !== undefined ? [trueId] : undefined;
        const made = unknown.made;
        attempt({
          do: "settle", effect: unknown.id, as: arrivals.has(unknown.id) ? "sent" : "rejected", answer,
          ...(truth && made && made.length === truth.length ? { truth } : {}),
        });
        if (unknown.guess !== undefined && !arrivals.has(unknown.id)) wrongAt.set(unknown.id, now);
        if (unknown.guess !== undefined) tellWaiting(unknown);
      }
      const rejected = [...ledger.effects.values()].find((effect) => effect.state === "rejected" && !effect.passed);
      if (rejected && roll(2)) run({ do: "pass", effect: rejected.id });
    },
    crash,
    () => watch(roll(4) === 0),
    sayNo,
  ];
  const often = [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 2, 2, 2, 3, 4, 5, 5, 6, 6, 6, 6, 7, 8, 9, 9, 10];

  for (let step = 0; step < steps; step++) {
    now = step;
    moves[often[roll(often.length)]!]!();

    for (const effect of ledger.effects.values()) {
      const count = arrivals.get(effect.id) ?? 0;
      assert.ok(count <= 1, `${effect.id} arrived ${count} times`);
      if (effect.state === "held" || effect.state === "approved" || effect.state === "discarded")
        assert.equal(count, 0, `${effect.id} is ${effect.state}, and it arrived`);
      if (effect.state === "held" && effect.guess !== undefined) assert.ok(!never.has(same(effect)), `${effect.id} is held, and a person has said always no to the same`);
      if (effect.state === "sent") assert.equal(count, 1, `${effect.id} is sent, and it never arrived`);
      assert.ok(!(undone.has(effect.id) && count > 0), `${effect.id} arrived after an undo discarded it`);
    }
    // Of any two histories that part, at most one was ever released after the parting, unless an undo gave it up.
    const real = [...ledger.effects.values()].filter(({ id, state }) => arrivals.has(id) || (state !== "held" && state !== "discarded" && !saidNo.has(id))).map((effect) => effect.segment);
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
    // Promise 6: a program gets a guess only where a route says so, and the reviewer sees each guess; and every id
    // we made up for a guess the program holds, the reviewer sees too.
    for (const effect of ledger.effects.values())
      assert.ok(effect.route !== "shop" || effect.guess === GUESS || (effect.no !== undefined && effect.refused !== undefined), `${effect.id} is on a route that names a guess, and the reviewer is not shown it`);
    for (const guest of guests.values()) {
      if (!ledger.open.has(guest.id)) continue;
      for (const asked of guest.memory)
        if (asked.said === "guess") {
          const effect = effectsOn(ledger, ledger.open.get(guest.id)!).find((effect) => effect.key === asked.key);
          assert.ok(effect?.guess === GUESS && effect.made?.length === 1, `the program was given the guess, and the reviewer is not shown it or its made-up id`);
        }
    }
    // What the world was asked carries no id we made up: what is sent is what was reviewed, except that each
    // listed made-up id is replaced by the true one (promise 1), in the body, in the website's path, and in the
    // headers of its own.
    for (const effect of ledger.effects.values())
      if (arrivals.has(effect.id)) {
        const left = wire.get(effect.id) ?? "";
        const madeUp = [...ledger.effects.values()].flatMap(({ made }) => made ?? []).find((id) => left.includes(id));
        assert.ok(madeUp === undefined, `${effect.id} arrived carrying ${madeUp}, an id we made up`);
      }
    // What was sent carries the true ids in the places of the made-up ones, and they are on disk: a crash cannot
    // lose what was sent in their place.
    for (const effect of ledger.effects.values())
      if (effect.made && effect.state === "sent")
        assert.ok(effect.truth?.length === effect.made.length, `${effect.id} was sent with ids we made up, and the true ones are not on disk`);
    // Promise 7: once a guess is known wrong, nothing that was asked for after the save leaves, and the program is
    // told the truth once the machine has gone back. What arrived before the guess was known wrong went on its way
    // while the answer was still to come, and is honest.
    for (const effect of ledger.effects.values()) {
      if (!arrivals.has(effect.id) || effect.verdict === "wrong") continue;
      const stopped = effectsOn(ledger, effect.segment).find((before) =>
        // A person's no was never sent, and stops only what was asked for on its guess: see `arrive`.
        before.id !== effect.id && !saidNo.has(before.id) && before.verdict === "wrong" && !before.told && (wrongAt.get(before.id) ?? Infinity) < arrivedAt.get(effect.id)!);
      assert.ok(stopped === undefined, `${effect.id} arrived after ${stopped?.id} was known wrong, and was not told the truth`);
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
  // The watcher comes by until it has nothing to do. Then no program holds a wrong guess, in whatever copy it runs. One round
  // is enough, unless a person said no to an earlier request while an undo was half done: each round goes further back.
  watch();
  if (fault === "none" && saidNo.size === 0) assert.deepEqual(toRewind(ledger), [], "one round of the watcher puts everything right");
  for (let rounds = ledger.segments.size; rounds > 0 && toRewind(ledger).length; rounds--) watch();
  if (fault === "none") assert.deepEqual(toRewind(ledger), [], "the watcher puts everything right");
  for (const guest of guests.values()) {
    if (!ledger.open.has(guest.id)) continue;
    for (const asked of guest.memory)
      if (asked.said === "guess") {
        const effect = effectsOn(ledger, ledger.open.get(guest.id)!).find((each) => each.key === asked.key);
        assert.ok(effect === undefined || effect.verdict !== "wrong", `${effect?.id} was guessed wrong, and its program still holds the guess`);
      }
  }
  // What was written is what is read back.
  const again = empty();
  for (const row of disk) evolve(again, JSON.parse(row) as Event);
  if (fault === "none") assert.deepEqual(again, ledger);
  return tally;
}

const HISTORIES = Number(process.env["HISTORIES"] ?? 5000);
const FIRST = Number(process.env["SEED"] ?? 1);

test(`${HISTORIES} random histories keep every promise`, () => {
  const total = { refused: 0, crashes: 0, delivered: 0, said_no: 0, remembered: 0 };
  for (let seed = FIRST; seed < FIRST + HISTORIES; seed++) {
    try {
      const { refused, crashes, delivered, said_no, remembered } = history(seed, 80, "none");
      total.remembered += remembered;
      total.refused += refused;
      total.crashes += crashes;
      total.delivered += delivered;
      total.said_no += said_no;
    } catch (error) {
      throw new Error(`SEED=${seed}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  }
  console.log(JSON.stringify({ histories: HISTORIES, first_seed: FIRST, ...total }));
  assert.ok(total.crashes > HISTORIES && total.delivered > HISTORIES && total.said_no > HISTORIES / 2 && total.remembered > HISTORIES / 4, "the histories must do enough to mean something");
});

for (const fault of ["no-gate", "send-before-write", "undo-keeps-held", "commit-keeps-branches", "forget-what-left", "half-read", "guess-unsaid", "guess-unsaved", "wrong-guess-kept", "mapping-lost", "made-up-sent", "copy-keeps-guess", "told-frees-all", "no-unwritten", "no-after-commit", "always-forgotten", "always-only-one"] as const) {
  test(`the checks notice a ledger with the fault ${fault}`, () => {
    for (let seed = 1; seed <= 5000; seed++) {
      try {
        history(seed, 80, fault);
      } catch (error) {
        if (error instanceof assert.AssertionError) return;
        if (!(error instanceof Refused)) throw error;
      }
    }
    assert.fail("5000 histories went by and nothing was noticed");
  });
}
