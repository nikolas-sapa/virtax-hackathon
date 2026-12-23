// The watcher: a service of its own, on the server beside the undo command. It does by itself what a guess needs:
// saves a machine while a program in it waits for its answer, and puts the machine back to that moment when the true
// answer was not what was guessed. The ledger says which. It is not the gateway, which the machines can reach: only
// this service, like the person who runs `undo`, holds the key to virtax.
//
// It remembers nothing. Killed anywhere, it is started again, reads what is left to do, and finishes it. When nobody
// can tell what became of a request, it does nothing: a person decides.
import { setTimeout as sleep } from "node:timers/promises";
import { connect } from "virtax";
import { Controller } from "./controller.ts";
import { operator, type Operator } from "./operator.ts";
import { leftAccount } from "./show.ts";

const EVERY_MS = 50;
/** After something failed: what is wrong seldom passes at once, and each try is a line in the log. */
const AFTER_FAILURE_MS = 1_000;

/** One look at the ledger, and everything it asks for. Says what was done, and whether anything failed. */
export async function once(gateway: Operator, controller: Controller): Promise<{ did: string[]; failed: boolean }> {
  const { save, rewind } = await gateway.guesses();
  const did: string[] = [];
  let failed = false;
  const failure = (what: string) => (error: unknown): void => {
    failed = true;
    console.error(`${what}: ${(error as Error).message}`);
  };
  for (const { effect, checkpoint, machines } of rewind) {
    try {
      // An undo that was cut short goes on under the name of the machine it was begun for.
      let from = machines[0]!;
      for (const machine of machines.length > 1 ? machines : []) if (await controller.insteadOf(machine)) from = machine;
      const { machine, left, ms } = await controller.undo(from, checkpoint);
      did.push(`${effect} was guessed wrong: ${from} went back to ${checkpoint} as ${machine.id}, in ${ms.toFixed(0)} ms`);
      if (left.length) did.push(leftAccount(left));
    } catch (error) {
      failure(`${effect} was guessed wrong, and its machine did not go back`)(error);
    }
  }
  const going = new Set(rewind.flatMap(({ machines }) => machines));
  await Promise.all(save.filter((machine) => !going.has(machine)).map(async (machine) => {
    try {
      const { checkpoint, ms } = await controller.checkpoint(machine, "guess");
      did.push(`${machine} was saved as ${checkpoint} while a program waited, in ${ms.toFixed(0)} ms`);
    } catch (error) {
      failure(`machine ${machine} was not saved while a program waited`)(error);
    }
  }));
  return { did, failed };
}

if (import.meta.main) {
  const gateway = operator(process.env["UNDO_SOCKET"] ?? "/var/lib/virtax/services/host/undo/operator.sock");
  const controller = new Controller(await connect(), gateway);
  console.log("the watcher saves machines for a guess, and puts them back when it was wrong");
  for (;;) {
    const { did, failed } = await once(gateway, controller).catch((error: unknown) => {
      // The gateway is starting, or was killed.
      console.error((error as Error).message);
      return { did: [], failed: true };
    });
    for (const line of did) console.log(line);
    await sleep(failed ? AFTER_FAILURE_MS : EVERY_MS);
  }
}
