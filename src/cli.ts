#!/usr/bin/env node
// The operator's command line. Runs on the server, as a user who may open the gateway's socket.
import { GiB, connect } from "virtax";
import { Controller } from "./controller.ts";
import { type Effect } from "./ledger.ts";
import { operator } from "./operator.ts";

const USAGE = `undo start NAME IMAGE [-- ARGS…]     start an agent's machine that can reach nothing but the gateway
undo checkpoint MACHINE [LABEL]      save the machine, memory included
undo ls                              checkpoints, machines and effects
undo review CHECKPOINT               what a commit would release, in full
undo commit CHECKPOINT MANIFEST      release exactly what was reviewed, and give up every other branch
undo back MACHINE CHECKPOINT         put the machine back, and discard what it asked for since
undo fork CHECKPOINT                 another machine from there, on a branch of its own
undo settle EFFECT sent|rejected     say what became of an effect in doubt
undo clean                           remove machines whose history is over`;

/** Agents write these texts: control and direction characters must not reach the reviewer's terminal as such. */
const shown = (text: string): string => text.replace(/[\p{Cc}\p{Cf}]/gu, (character) => `\\u{${character.codePointAt(0)!.toString(16)}}`);
const line = (effect: Effect): string =>
  `  ${effect.id}  ${effect.state.padEnd(9)}  ${effect.route}  ${shown(effect.body)}${effect.repeats ? `  REPEATS ${effect.repeats}, which already left` : ""}`;

const [verb, ...rest] = process.argv.slice(2);
const need = (at: number): string => rest[at] ?? (console.error(USAGE), process.exit(2));
const gateway = operator(process.env["UNDO_SOCKET"] ?? "/var/lib/virtax/services/host/undo/operator.sock");

async function withMachines<Answer>(use: (controller: Controller) => Promise<Answer>): Promise<Answer> {
  const client = await connect();
  try {
    return await use(new Controller(client, gateway));
  } finally {
    await client.close();
  }
}

switch (verb) {
  case "start": {
    const dashes = rest.indexOf("--");
    const machine = await withMachines((c) => c.start({ name: need(0), image: need(1), cpus: 1, memory: GiB(1), ...(dashes < 0 ? {} : { args: rest.slice(dashes + 1) }) }));
    console.log(machine.id);
    break;
  }
  case "checkpoint": {
    const { checkpoint, ms } = await withMachines((c) => c.checkpoint(need(0), rest[1]));
    console.log(checkpoint);
    console.error(`saved in ${ms.toFixed(0)} ms`);
    break;
  }
  case "ls": {
    const { segments, effects } = await gateway.ledger();
    for (const segment of segments) {
      console.log(`${segment.id}  ${segment.state}  ${segment.machine}  ${segment.parent ? `after ${segment.parent}` : "the start"}${segment.label ? `  ${shown(segment.label)}` : ""}`);
      for (const effect of effects) if (effect.segment === segment.id) console.log(line(effect));
    }
    break;
  }
  case "review": {
    const { releases, manifest } = await gateway.checkpoint(need(0));
    console.log(releases.map(line).join("\n") || "  nothing");
    console.log(`\nundo commit ${need(0)} ${manifest}`);
    break;
  }
  case "commit": {
    await gateway.run({ do: "commit", checkpoint: need(0), manifest: need(1) });
    const { path } = await gateway.checkpoint(need(0));
    const { effects } = await gateway.ledger();
    console.log(effects.filter((effect) => path.some(({ id }) => id === effect.segment)).map(line).join("\n") || "  nothing");
    break;
  }
  case "back": {
    const { machine, left, ms } = await withMachines((c) => c.undo(need(0), need(1)));
    console.log(machine.id);
    console.error(`running again after ${ms.toFixed(0)} ms`);
    if (left.length) console.error(`This could NOT be taken back, it left before the undo:\n${left.map(line).join("\n")}`);
    break;
  }
  case "fork":
    console.log((await withMachines((c) => c.fork(need(0)))).id);
    break;
  case "settle": {
    const as = need(1);
    if (as !== "sent" && as !== "rejected") need(9);
    await gateway.run({ do: "settle", effect: need(0), as: as as "sent" | "rejected", answer: "settled by hand" });
    break;
  }
  case "clean":
    console.log((await withMachines((c) => c.clean())).join("\n"));
    break;
  default:
    need(rest.length);
}
