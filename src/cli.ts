#!/usr/bin/env node
// The operator's command line. Runs on the server, as a user who may open the gateway's socket.
import { GiB, connect } from "virtax";
import { Controller } from "./controller.ts";
import { type Effect } from "./ledger.ts";
import { operator } from "./operator.ts";

const USAGE = `undo start NAME IMAGE [-- ARGS…]     start an agent's machine that can reach nothing but the gateway;
                                     run programs that call websites in it once this has returned
undo checkpoint MACHINE [LABEL]      save the machine, memory included
undo ls                              checkpoints, machines and effects
undo review CHECKPOINT [--json]      what a commit would release, in full
undo commit CHECKPOINT MANIFEST      release exactly what was reviewed, and give up every other branch
undo back MACHINE CHECKPOINT         put the machine back, and discard what it asked for since
undo hold MACHINE [LABEL]            save the machine, memory included, and put it to sleep while a person
                                     decides: it holds no processors and no worker's memory; what it
                                     still costs is its disks and its saved memory in the pool. A
                                     commit wakes it, and the same process carries on
undo fork CHECKPOINT                 another machine from there, on a branch of its own
undo settle EFFECT sent|rejected     say what became of an effect in doubt
undo pass EFFECT                     let the effects after a rejected one go on without it
undo clean                           remove machines whose history is over`;

/** Agents write these texts, and could try to look like part of our own output. Control, direction and odd space
 *  characters are spelled out, long runs of spaces counted, and every row of a long text is marked as the agent's. */
const shown = (text: string): string =>
  text
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u00a0\u2000-\u200a\u3000]/gu, (character) => `\\u{${character.codePointAt(0)!.toString(16)}}`)
    .replace(/ {4,}/g, (spaces) => `<${spaces.length} spaces>`);
/** Rows that no terminal of 80 columns wraps: a row it wrapped would go on without its mark. */
const rows = (text: string): string[] => text.match(/[\u1100-\u{10ffff}]/u.test(text) ? /.{1,35}/gu : /.{1,70}/gu) ?? [];
const line = ({ id, state, passed, route, repeats, like, web, body }: Effect): string =>
  [
    `  ${id}  ${state}${passed ? ", passed over" : ""}  ${route}`,
    ...(repeats ? [`    REPEATS ${repeats}, which already left`] : []),
    ...(like ? [`    SAME AS ${like}: meant twice, or the program lost the answer and asked again`] : []),
    ...(web?.without ? ["    WITHOUT these credentials of the program's own:", ...web.without.flatMap(rows).map((row) => `    - ${row}`)] : []),
    ...(web ? [`${web.method} ${web.path}`, ...Object.entries(web.headers).map(([name, value]) => `${name}: ${value}`)] : []).flatMap((text) => rows(shown(text)).map((row) => `    > ${row}`)),
    ...(web?.binary ? ["    not text, here in base64:"] : []),
    ...rows(shown(body)).map((row) => `    | ${row}`),
  ].join("\n");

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
    if (rest.includes("--json")) {
      console.log(JSON.stringify({ releases, manifest }));
      break;
    }
    console.log(releases.map(line).join("\n") || "  nothing");
    console.log(`\nundo commit ${need(0)} ${manifest}`);
    break;
  }
  case "commit": {
    await gateway.run({ do: "commit", checkpoint: need(0), manifest: need(1) });
    const { path } = await gateway.checkpoint(need(0));
    const { effects } = await gateway.ledger();
    const released = effects.filter((effect) => path.some(({ id }) => id === effect.segment));
    console.log(released.map(line).join("\n") || "  nothing");
    let failed = false;
    if (released.some((effect) => effect.state !== "sent" && !effect.passed)) {
      console.error("NOT all of it was sent. Say what became of an unknown one with `undo settle`, or let the rest go on past a rejected one with `undo pass`.");
      failed = true;
    }
    // A commit works while the machine sleeps, and wakes it: the same process carries on where it slept. The commit
    // itself has happened by now, so a wake that cannot be done is said, not failed.
    try {
      const ms = await withMachines((c) => c.wake(need(0)));
      if (ms !== undefined) console.error(`awake after ${ms.toFixed(0)} ms; the same process carries on`);
    } catch (error) {
      console.error(`committed, but it did not wake: ${error instanceof Error ? error.message : error}`);
    }
    if (failed) process.exitCode = 1;
    break;
  }
  case "back": {
    const { machine, left, ms } = await withMachines((c) => c.undo(need(0), need(1)));
    console.log(machine.id);
    console.error(`running again after ${ms.toFixed(0)} ms`);
    if (left.length) console.error(`This could NOT be taken back, it left before the undo:\n${left.map(line).join("\n")}`);
    break;
  }
  case "hold": {
    const { checkpoint, checkpoint_ms, sleep_ms } = await withMachines((c) => c.hold(need(0), rest[1]));
    console.log(checkpoint);
    console.error(`saved in ${checkpoint_ms.toFixed(0)} ms, asleep ${sleep_ms.toFixed(0)} ms more`);
    console.error("it costs nothing now but its disks and its saved memory in the pool");
    console.error("commit when the person has decided: the machine wakes, the same process carries on");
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
  case "pass":
    await gateway.run({ do: "pass", effect: need(0) });
    break;
  case "clean":
    console.log((await withMachines((c) => c.clean())).join("\n"));
    break;
  default:
    need(rest.length);
}
