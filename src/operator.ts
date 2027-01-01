// The operator's side of the gateway's Unix socket.
import { request } from "node:http";
import type { Guest } from "./gateway.ts";
import type { Command, Effect, Event, Rewind, Segment, Waits } from "./ledger.ts";
import type { Receipt } from "./receipt.ts";

export interface Operator {
  run(command: Command): Promise<{ event: Event | null }>;
  /** Releases exactly what was reviewed in each of these, or nothing at all. `even`: a grant in one of them has
   *  expired, and the person says it may go anyway. */
  commit(reviewed: readonly { checkpoint: string; manifest: string; even?: boolean }[]): Promise<{ committed: number }>;
  /** What the undo of `machine` to `checkpoint` could not take back. */
  undone(machine: string, checkpoint: string): Promise<{ left: Effect[] }>;
  /** Of messages and replies only who said them to whom, and never what. */
  ledger(): Promise<{ segments: Segment[]; effects: Effect[]; messages: { id: string; segment: string; to: string; method?: string; path?: string }[]; replies: { id: string; segment: string; message: string }[] }>;
  /** One effect's row of the journal, with the digests a stranger checks, and the state at print time. */
  receipt(id: string): Promise<Receipt>;
  checkpoint(id: string): Promise<{ path: Segment[]; releases: Effect[]; manifest: string; atOnce: Record<string, number>; refusedAgain: Effect[]; waits: Waits[]; asked: Effect[] }>;
  /** The machines of the group. `gone`: it was removed, and what it had saved can still be sent. `back`: how many of them are to go back first. */
  group(): Promise<{ machines: { name: string; machine: string; checkpoint?: string; unsaved: string[]; gone?: true }[]; back: number }>;
  /** What the guesses ask of whoever moves machines: which to save, which to put back, and
   *  which were put back by an undo that did not finish. And whose gate is closed, by a save that runs or was cut short. */
  guesses(): Promise<{ save: string[]; rewind: Rewind[]; finish: { machine: string; insteadOf: string }[]; gated: { machine: string; ticket: string }[] }>;
  /** What to give a machine at its start. */
  guest(): Promise<{ guest: Guest }>;
}

export function operator(socketPath: string): Operator {
  const call = <Answer>(method: string, path: string, body = ""): Promise<Answer> =>
    new Promise((done, failed) => {
      const asked = request({ socketPath, method, path }, async (response) => {
        try {
          let text = "";
          for await (const chunk of response) text += String(chunk);
          const answer = JSON.parse(text) as Answer & { error?: string; message?: string };
          if (response.statusCode === 200) done(answer);
          else failed(Object.assign(new Error(`the gateway refused: ${answer.message ?? answer.error}`), { code: answer.error }));
        } catch (error) {
          failed(error);
        }
      });
      asked.once("error", failed).end(body);
    });
  return {
    run: (command) => call("POST", "/run", JSON.stringify(command)),
    commit: (reviewed) => call("POST", "/commit", JSON.stringify(reviewed)),
    undone: (machine, checkpoint) => call("GET", `/undone/${machine}/${checkpoint}`),
    ledger: () => call("GET", "/ledger"),
    receipt: (id) => call("GET", `/receipt/${encodeURIComponent(id)}`),
    checkpoint: (id) => call("GET", `/checkpoints/${id}`),
    group: () => call("GET", "/group"),
    guesses: () => call("GET", "/guesses"),
    guest: () => call("GET", "/guest"),
  };
}
