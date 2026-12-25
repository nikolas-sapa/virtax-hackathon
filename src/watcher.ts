// The watcher: a service of its own, on the server beside the undo command. It does by itself what a guess needs:
// saves a machine while a program in it waits for its answer, and puts the machine back to that moment when the true
// answer was not what was guessed. In a group those are all the machines that could have heard of it, and they go back at the
// same time. The ledger says which. It is not the gateway, which the machines can reach: only
// this service, like the person who runs `undo`, holds the key to virtax.
//
// Nothing that it must do is in its memory alone. Killed anywhere, it is started again, reads what is left to do, and
// finishes it. When nobody can tell what became of a request, it does nothing: a person decides.
import { setTimeout as sleep } from "node:timers/promises";
import { connect } from "virtax";
import { Controller, GUESS, TAKE_OVER_MS } from "./controller.ts";
import { operator, type Operator } from "./operator.ts";
import { leftAccount } from "./show.ts";

const EVERY_MS = 50;
/** What failed is tried again after this, and then after twice as long each time. */
const AGAIN_MS = { first: 1_000, most: 60_000 };
/** An undo makes a machine and has it ready in less. One that takes longer was cut short, by a kill or a failure. */
const CUT_SHORT_MS = 10_000;

export class Watcher {
  readonly #gateway: Operator;
  readonly #controller: Controller;
  readonly #say: (line: string) => void;
  readonly #cutShort: number;
  readonly #takeOver: number;
  /** Under way now. Each is on its own, so that a machine that hangs keeps nobody else waiting. */
  readonly #busy = new Set<string>();
  readonly #failed = new Map<string, { until: number; wait: number; tried: number }>();
  readonly #unfinished = new Map<string, number>();
  /** By machine, the closing of its gate that we see, and since when. */
  readonly #gates = new Map<string, { ticket: string; since: number }>();

  constructor(gateway: Operator, controller: Controller, say: (line: string) => void, cutShort = CUT_SHORT_MS, takeOver = TAKE_OVER_MS) {
    this.#gateway = gateway;
    this.#controller = controller;
    this.#say = say;
    this.#cutShort = cutShort;
    this.#takeOver = takeOver;
  }

  /** Looks at the ledger once and begins what it asks for. Gives back what was begun, to wait for or not. */
  async look(): Promise<Promise<void>[]> {
    const { save, rewind, finish, gated } = await this.#gateway.guesses();
    const begun: (Promise<void> | undefined)[] = [];
    for (const { effect, checkpoint, machines, refused, name } of rewind) {
      const why = `${effect} was ${refused ? "refused by a person" : "guessed wrong"}`;
      begun.push(this.#begin(checkpoint, `${why}, and ${name ?? "its machine"} did not go back`, async () => {
        // An undo that was cut short goes on under the name of the machine it was begun for.
        let from = machines[0]!;
        for (const machine of machines.length > 1 ? machines : []) if (await this.#controller.insteadOf(machine)) from = machine;
        const { machine, left, ms } = await this.#controller.undo(from, checkpoint);
        this.#say(`${why}: ${name === undefined ? "" : `${name}, `}${from} went back to ${checkpoint} as ${machine.id}, in ${ms.toFixed(0)} ms`);
        if (left.length) this.#say(leftAccount(left));
      }));
    }

    const now = performance.now();
    for (const machine of this.#unfinished.keys()) if (!finish.some((each) => each.machine === machine)) this.#unfinished.delete(machine);
    for (const { machine, insteadOf } of finish) {
      if (!this.#unfinished.has(machine)) this.#unfinished.set(machine, now);
      if (now - this.#unfinished.get(machine)! < this.#cutShort) continue;
      begun.push(this.#begin(`the undo of ${insteadOf}`, `the undo that made ${machine} is not finished`, async () => {
        await this.#controller.finish(machine, insteadOf);
        this.#say(`${machine} took the place of ${insteadOf}, and an undo that was cut short is finished`);
      }));
    }

    // A gate that nobody opens any more: its watcher was killed during a save. If there is a save to make, that takes it over.
    // But what the save was for may be gone. A new closing, such as a person's, is a new ticket, and has its own time.
    for (const machine of this.#gates.keys()) if (!gated.some((each) => each.machine === machine)) this.#gates.delete(machine);
    for (const { machine, ticket } of gated) {
      if (this.#gates.get(machine)?.ticket !== ticket) this.#gates.set(machine, { ticket, since: now });
      if (now - this.#gates.get(machine)!.since < this.#takeOver) continue;
      begun.push(this.#begin(`the gate of ${machine}`, `the gate of ${machine} is still closed`, async () => {
        const { event } = await this.#gateway.run({ do: "open-gate", machine, ticket });
        if (event) this.#say(`${machine} goes on: a save of it was cut short, and had left its gate closed`);
      }));
    }

    const going = new Set(rewind.flatMap(({ machines }) => machines));
    for (const machine of save)
      if (!going.has(machine)) begun.push(this.#begin(machine, `machine ${machine} was not saved while a program waited`, async (tried) => {
        const { checkpoint, ms } = await this.#controller.checkpoint(machine, GUESS, tried);
        this.#say(`${machine} was saved as ${checkpoint} while a program waited, in ${ms.toFixed(0)} ms`);
      }));
    return begun.filter((each) => each !== undefined);
  }

  #begin(what: string, failure: string, work: (tried: number) => Promise<void>): Promise<void> | undefined {
    const before = this.#failed.get(what);
    if (this.#busy.has(what) || (before && performance.now() < before.until)) return undefined;
    this.#busy.add(what);
    const tried = before?.tried ?? 0;
    return work(tried)
      .then(() => void this.#failed.delete(what))
      .catch((error: unknown) => {
        const wait = Math.min(AGAIN_MS.most, before ? before.wait * 2 : AGAIN_MS.first);
        this.#failed.set(what, { until: performance.now() + wait, wait, tried: tried + 1 });
        console.error(`${failure}: ${(error as Error).message}. Trying again in ${wait / 1000} s`);
      })
      .finally(() => this.#busy.delete(what));
  }
}

if (import.meta.main) {
  const gateway = operator(process.env["UNDO_SOCKET"] ?? "/var/lib/virtax/services/host/undo/operator.sock");
  const watcher = new Watcher(gateway, new Controller(await connect(), gateway), console.log);
  console.log("the watcher saves machines for a guess, and puts them back when it was wrong");
  for (let silent = false; ; ) {
    try {
      await watcher.look();
      silent = false;
    } catch (error) {
      // The gateway is starting, or was killed.
      if (!silent) console.error(`the gateway does not answer: ${(error as Error).message}`);
      silent = true;
    }
    await sleep(EVERY_MS);
  }
}
