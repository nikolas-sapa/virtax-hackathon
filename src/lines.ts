// The connections of ordinary programs. They send no key, so one that loses an answer and asks again is held twice.
//
// A checkpoint must therefore never fall between the ledger taking such a request and the program having its answer:
// the copy would remember a question, and the original an answer. Two rules see to it. While a machine's gate is
// closed, new requests wait and the ledger knows nothing of them. And the gate counts as closed only once every
// request that was taken has its answer read, which a program shows by closing the connection.
//
// The one exception is a request on a route that names a guess, taken by the gateway from the machine's relay: the
// machine is SAVED while the program waits, on purpose, and the guess is served once the checkpoint is sealed.
// What the copy remembers is the program still waiting, with the relay's key in its memory, which is what the
// experiment in killtest 6 is about. Such a connection is never taken here.
import { EventEmitter, once } from "node:events";
import type { Socket } from "node:net";

/** The program is gone: it has closed its side, or broke off. */
export const hungUp = (socket: Socket): boolean => socket.destroyed || socket.readableEnded;

export class Lines {
  /** Connections, by machine, whose request the ledger took and which the program has not closed yet. */
  readonly #reading = new Map<string, Set<Socket>>();
  readonly #changes = new EventEmitter().setMaxListeners(0);

  /** Something may be true now that someone here waits for. */
  changed(): void {
    this.#changes.emit("change");
  }

  /** Waits until `ready`, for at most `ms`, and says whether it is. */
  async until(ready: () => boolean, ms: number): Promise<boolean> {
    const signal = AbortSignal.timeout(ms);
    while (!ready()) {
      if (signal.aborted) return false;
      await once(this.#changes, "change", { signal }).catch((error: unknown) => {
        if (!signal.aborted) throw error;
      });
    }
    return true;
  }

  /** Our side ends after the answer, and then listens for the program to close its own, `ms` at most. Node would
   *  otherwise drop the connection at once, and we would never know. */
  follow(socket: Socket, ms: number): void {
    // Whoever waits for this program must know at once that it is gone, and let go of what it sent.
    socket.once("close", () => this.changed());
    socket.destroySoon = () => {
      socket.end();
      const enough = setTimeout(() => socket.destroy(), ms).unref();
      socket.once("close", () => clearTimeout(enough));
    };
  }

  /** The ledger has just taken a request that came on `socket`. One on a route that names a guess is never taken:
   *  the machine is saved while it waits for its answer, on purpose. */
  took(machine: string, socket: Socket, guess = false): void {
    if (guess) return;
    const reading = this.#reading.get(machine) ?? new Set();
    this.#reading.set(machine, reading.add(socket));
    socket.once("close", () => {
      reading.delete(socket);
      if (reading.size === 0 && this.#reading.get(machine) === reading) this.#reading.delete(machine);
      this.changed();
    });
  }

  /** Whether every program of `machine` has read its answer, given `ms` to do so. */
  quiet(machine: string, ms: number): Promise<boolean> {
    return this.until(() => !this.#reading.has(machine), ms);
  }
}
