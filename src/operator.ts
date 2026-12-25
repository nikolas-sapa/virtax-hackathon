// The operator's side of the gateway's Unix socket.
import { request } from "node:http";
import type { Guest } from "./gateway.ts";
import type { Command, Effect, Event, Rewind, Segment } from "./ledger.ts";

export interface Operator {
  run(command: Command): Promise<{ event: Event | null }>;
  /** What the undo of `machine` to `checkpoint` could not take back. */
  undone(machine: string, checkpoint: string): Promise<{ left: Effect[] }>;
  /** Of messages and replies only who said them to whom, and never what. */
  ledger(): Promise<{ segments: Segment[]; effects: Effect[]; messages: { id: string; segment: string; to: string; method?: string; path?: string }[]; replies: { id: string; segment: string; message: string }[] }>;
  checkpoint(id: string): Promise<{ path: Segment[]; releases: Effect[]; manifest: string; atOnce: Record<string, number>; refusedAgain: Effect[] }>;
  /** What the guesses ask of whoever moves machines: which to save, which to put back, and
   *  which were put back by an undo that did not finish. */
  guesses(): Promise<{ save: string[]; rewind: Rewind[]; finish: { machine: string; insteadOf: string }[] }>;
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
    undone: (machine, checkpoint) => call("GET", `/undone/${machine}/${checkpoint}`),
    ledger: () => call("GET", "/ledger"),
    checkpoint: (id) => call("GET", `/checkpoints/${id}`),
    guesses: () => call("GET", "/guesses"),
    guest: () => call("GET", "/guest"),
  };
}
