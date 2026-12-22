// The operator's side of the gateway's Unix socket.
import { request } from "node:http";
import type { Guest } from "./gateway.ts";
import type { Command, Effect, Event, Segment } from "./ledger.ts";

export interface Operator {
  run(command: Command): Promise<{ event: Event | null }>;
  /** What the undo of `machine` to `checkpoint` could not take back. */
  undone(machine: string, checkpoint: string): Promise<{ left: Effect[] }>;
  ledger(): Promise<{ segments: Segment[]; effects: Effect[] }>;
  checkpoint(id: string): Promise<{ path: Segment[]; releases: Effect[]; manifest: string }>;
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
          else failed(new Error(`the gateway refused: ${answer.message ?? answer.error}`));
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
    guest: () => call("GET", "/guest"),
  };
}
