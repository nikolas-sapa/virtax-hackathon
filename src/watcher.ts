// The watcher: a service of its own, on the server beside the undo command. It watches the ledger for a guessed
// request whose true answer was not what was guessed, and does what `undo back` does: discards what was asked for
// after the save, and puts the machine back to the checkpoint taken while its program waited, where the program
// still waits for its answer, with the relay's key in its memory. It is not the gateway, which the machines can
// reach: only this service, like the person who runs `undo`, holds the key to virtax.
//
// In doubt after a crash or a timeout: it does nothing. A person decides, as today.
import { connect } from "virtax";
import { Controller } from "./controller.ts";
import { operator, type Operator } from "./operator.ts";
import { leftAccount } from "./show.ts";

const EVERY_MS = 200;

/** One pass over the ledger. Every guessed effect whose true answer was not what was guessed, and that was asked
 *  for on a checkpoint (so the machine was saved while it waited), is rewound: the machine that asked is put back
 *  there. Says what it did, one line per rewind. */
export async function once(gateway: Operator, controller: Controller, handled: Set<string>): Promise<string[]> {
  const { effects, segments } = await gateway.ledger();
  const did: string[] = [];
  for (const effect of effects) {
    if (effect.verdict !== "wrong" || handled.has(effect.id)) continue;
    handled.add(effect.id);
    // The checkpoint taken while the program waited. Saved elsewhere, or not saved at all: a person decides.
    const at = segments.find((segment) => segment.id === effect.segment);
    if (at === undefined || at.state !== "sealed") continue;
    // And a copy that was put back instead of this machine runs already: the rewind happened, however long ago,
    // even before this service last started. Only the machine's program still waiting for the truth is new.
    if (await controller.insteadOf(effect.machine)) continue;
    try {
      const { machine, left } = await controller.undo(effect.machine, at.id);
      // An undo after a commit can void committed segments: what had already left is said, as `undo back` says it.
      did.push(`${effect.id} was guessed wrong: ${effect.machine} went back to ${at.id} as ${machine.id}`);
      if (left.length) did.push(leftAccount(left));
    } catch (error) {
      // The machine is gone already, or the undo was refused: this effect has nothing left to ask for.
      console.error(`${effect.id}: ${(error as Error).message}`);
    }
  }
  return did;
}

if (import.meta.main) {
  const gateway = operator(process.env["UNDO_SOCKET"] ?? "/var/lib/virtax/services/host/undo/operator.sock");
  const client = await connect();
  const controller = new Controller(client, gateway);
  const handled = new Set<string>();
  console.log("the watcher watches for a wrong guess");
  for (;;) {
    for (const did of await once(gateway, controller, handled)) console.log(did);
    await new Promise((done) => setTimeout(done, EVERY_MS));
  }
}
