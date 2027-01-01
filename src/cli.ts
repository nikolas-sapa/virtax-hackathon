#!/usr/bin/env node
// The operator's command line. Runs on the server, as a user who may open the gateway's socket.
import { GiB, VirtaxError, connect } from "virtax";
import { Controller, NoImage, StillThere } from "./controller.ts";
import { operator } from "./operator.ts";
import { Refused } from "./ledger.ts";
import { blame, blameAccount } from "./blame.ts";
import { atOnceAccount, leftAccount, line, shown, waitsAccount, word } from "./show.ts";

const USAGE = `undo start NAME IMAGE [--cpus N] [--memory GIB] [--as HOST] [-- ARGS…]
                                     start an agent's machine that can reach nothing but the gateway;
                                     run programs that call websites in it once this has returned.
                                     --as: what the other machines of its group call it, such as
                                     warehouse.internal. The gateway must know that name (GROUP in infra/up.sh)
undo checkpoint MACHINE [LABEL]      save the machine, memory included
undo ls                              checkpoints, machines and effects
undo review CHECKPOINT [--json]      what a commit would release, in full, and what was asked at once
undo review --group [--json]         the same for the last save of each machine of the group, in one look
undo commit CHECKPOINT MANIFEST [CHECKPOINT MANIFEST…]
                                     release exactly what was reviewed, and give up every other branch.
                                     Of several, as in a group, all are committed or none.
                                     --even-expired: a grant in it ran out while it waited for you, and you
                                     send it anyway. Without it, an expired grant is refused and says so
undo refuse EFFECT REASON            say no to one request that was answered with a guess, before it is committed.
                                     Its machine goes back to the moment it asked, by itself, and is told the
                                     reason. What it asked for before stays, and what it asked for since is gone
undo refuse EFFECT REASON --always   the same, and whenever this agent asks the very same again, it is told no at once
undo allow EFFECT                    take that back: the next time it asks, a person decides again
undo back MACHINE CHECKPOINT         put the machine back, and discard what it asked for since
undo fork CHECKPOINT                 another machine from there, on a branch of its own
undo blame EFFECT                    who asked for the request, who heard of it, and what went back because of it
undo receipt EFFECT                  one request's row of the journal, as JSON, with the digests a stranger
                                     checks without the gateway: save it in a file and run
                                     node killtests/verify-receipt.ts on it. It says held, committed, sent,
                                     refused or undone — as the journal stood when the receipt was printed
undo settle EFFECT sent|rejected [TRUE_ID…|ANSWER]
                                     say what became of an effect in doubt. For a guessed effect, name the true
                                     ids in the same places as the ones made up (undo ls shows the order), when
                                     the true answer puts them somewhere the gateway cannot find them: what the
                                     made-up id held up then goes on, carrying the true id. For a rejected one,
                                     ANSWER is what the program is told, such as '402 {"status":"declined"}'
undo told EFFECT                      say the program that asked has the true answer in its hands, so the
                                      effects a wrong guess stopped may go on
undo pass EFFECT                     let the effects after a rejected one go on without it
undo forget MACHINE                  say that a machine of the group was removed, and does not come back. What it
                                     had not saved is given up, its name is free, and nobody waits for it
undo clean                           remove the machines and the saves whose history is over: undone, on a branch
                                     that lost, or of a machine that was forgotten`;

// What the gateway or virtax refuses is said in one line. Anything else is a fault of ours, and keeps its trace.
process.once("uncaughtException", (error: Error & { code?: string; syscall?: string }) => {
  if (error.syscall === "connect") console.error(`undo: the gateway does not answer (${error.code}). Is it set up, and are you root? See infra/up.sh.`);
  else console.error(error instanceof VirtaxError || error instanceof NoImage || error instanceof StillThere || error.message.startsWith("the gateway refused") ? `undo: ${error.message}` : error);
  process.exit(1);
});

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
    const size: Record<string, number> = { "--cpus": 1, "--memory": 1 };
    let as: string | undefined;
    const words = dashes < 0 ? rest : rest.slice(0, dashes);
    // Mistyped, it must not start a machine of another size, or under the name "--cpus".
    if (words.slice(0, 2).some((word) => word.startsWith("-"))) need(rest.length);
    for (let at = 2; at < words.length; at += 2) {
      if (words[at] === "--as" && words[at + 1]) {
        as = words[at + 1]!;
        continue;
      }
      if (!(words[at]! in size) || !/^[1-9]\d*$/.test(words[at + 1] ?? "")) need(rest.length);
      size[words[at]!] = Number(words[at + 1]);
    }
    const cpus = size["--cpus"]!, memory = GiB(size["--memory"]!);
    const machine = await withMachines((c) => c.start({ name: need(0), image: need(1), cpus, memory, ...(as === undefined ? {} : { as }), ...(dashes < 0 ? {} : { args: rest.slice(dashes + 1) }) }));
    console.log(machine.id);
    break;
  }
  case "checkpoint": {
    const slow = setTimeout(() => console.error("still saving: the server's disk is slow, or virtax waits for room in its storage pool"), 20_000);
    const { checkpoint, ms, savesLeft } = await withMachines((c) => c.checkpoint(need(0), rest[1])).finally(() => clearTimeout(slow));
    console.log(checkpoint);
    console.error(`saved in ${ms.toFixed(0)} ms`);
    if (savesLeft !== undefined && savesLeft <= 3) console.error(`virtax's storage pool has room for ${savesLeft} more saves. What a machine asks for after the last one cannot be sent until there is room again. A larger pool makes room, and \`undo clean\` does if there are histories that are over.`);
    break;
  }
  case "ls": {
    const { segments, effects } = await gateway.ledger();
    for (const segment of segments) {
      console.log(`${segment.id}  ${segment.state}  ${segment.machine}  ${segment.parent ? `after ${segment.parent}` : "the start"}${segment.name === undefined ? "" : `  called ${segment.name}`}${segment.heard ? `  heard ${segment.heard.join(", ")}` : ""}${segment.label ? `  ${shown(segment.label)}` : ""}`);
      if (segment.atOnce) console.log(atOnceAccount(segment.atOnce));
      for (const effect of effects) if (effect.segment === segment.id) console.log(line(effect));
    }
    break;
  }
  case "review": {
    if (rest[0] === "--group") {
      const { machines, back } = await gateway.group();
      const all = await Promise.all(machines.map(async (each) => ({ ...each, ...(each.checkpoint === undefined ? { releases: [], manifest: "nothing", atOnce: {}, refusedAgain: [], waits: [], asked: [] } : (({ path: _, ...review }) => review)(await gateway.checkpoint(each.checkpoint))) })));
      if (rest.includes("--json")) {
        console.log(JSON.stringify({ back, machines: all }));
        break;
      }
      if (!all.length) console.log("  no machine is in a group");
      for (const { name, machine, checkpoint, releases, unsaved, atOnce, refusedAgain, waits, asked, gone } of all) {
        console.log(`${name}  ${machine}  ${checkpoint ?? "not saved yet"}${gone ? "  removed since then" : ""}\n${releases.map(line).join("\n") || "  nothing"}`);
        if (waits.length) console.log(waitsAccount(waits));
        if (Object.keys(atOnce).length) console.log(atOnceAccount(atOnce));
        if (refusedAgain.length) console.log(`  Refused by itself, because a person had said always to the same request:\n${refusedAgain.map(line).join("\n")}`);
        const atOnceAsked = asked ?? [];
        if (atOnceAsked.length) console.log(`  ASKED AT ONCE, the site was named for this: ${[...atOnceAsked.reduce((count, { route }) => count.set(route, (count.get(route) ?? 0) + 1), new Map<string, number>())].map(([site, count]) => `${count} to ${site}`).join(", ")}\n${atOnceAsked.map(line).join("\n")}`);
        if (unsaved.length) console.log(`  NOT HERE YET: ${unsaved.join(", ")}, asked for since that save. To see it here: undo checkpoint ${machine}`);
        console.log();
      }
      const some = all.filter(({ releases }) => releases.length);
      if (back) console.log(`A guess was wrong, and ${back} of these machines ${back === 1 ? "has" : "have"} yet to go back. That happens by itself: look again after it.`);
      else if (some.length) console.log(`undo commit ${some.map(({ checkpoint, manifest }) => `${checkpoint} ${word(manifest)}`).join(" ")}`);
      break;
    }
    const { releases, manifest, atOnce, refusedAgain, waits, asked } = await gateway.checkpoint(need(0));
    if (rest.includes("--json")) {
      console.log(JSON.stringify({ releases, manifest, atOnce, refusedAgain, waits, asked }));
      break;
    }
    console.log(releases.map(line).join("\n") || "  nothing");
    if (waits.length) console.log(`\nOther machines must go first:\n${waitsAccount(waits)}`);
    if (Object.keys(atOnce).length) console.log(`\nBy this agent, its copies and the histories it was put back from:\n${atOnceAccount(atOnce)}`);
    if (refusedAgain.length) console.log(`\nRefused by itself, because a person had said always to the same request. \`undo allow EFFECT\` takes that back:\n${refusedAgain.map(line).join("\n")}`);
    // What left at once, without this commit and without any: the sites a person named for this. It is not
    // released here — it already left, and no undo of a branch takes it back, so it is named wherever the
    // history is read.
    const atOnceAsked = asked ?? [];
    if (atOnceAsked.length) {
      const where = [...atOnceAsked.reduce((count, { route }) => count.set(route, (count.get(route) ?? 0) + 1), new Map<string, number>())];
      console.log(`\nASKED AT ONCE, the site was named for this: ${where.map(([site, count]) => `${count} to ${site}`).join(", ")}`);
      console.log(atOnceAsked.map(line).join("\n"));
    }
    console.log(`\nundo commit ${need(0)} ${word(manifest)}`);
    const no = releases.find((effect) => effect.guess !== undefined);
    if (no) console.log(`undo refuse ${no.id} "the reason"     # or no to one of them`);
    break;
  }
  case "commit": {
    const even = rest.includes("--even-expired");
    const words = rest.filter((word) => word !== "--even-expired");
    if (words.length < 2 || words.length % 2) need(rest.length);
    const reviewed = Array.from({ length: words.length / 2 }, (_, at) => ({ checkpoint: words[2 * at]!, manifest: words[2 * at + 1]!, ...(even ? { even: true } : {}) }));
    try {
      await gateway.commit(reviewed);
    } catch (error) {
      const { message, syscall } = error as Error & { syscall?: string };
      if (syscall === "connect" || message.startsWith("the gateway refused")) throw error;
      // It may have written it down, and may have sent some.
      console.error(`The gateway went away before it answered (${message}), so we cannot say whether this was committed. When it is back, \`undo ls\` shows it.`);
      process.exitCode = 1;
      break;
    }
    const committed = await Promise.all(reviewed.map(({ checkpoint }) => gateway.checkpoint(checkpoint)));
    const path = committed.flatMap((each) => each.path);
    const { effects, segments } = await gateway.ledger();
    const released = effects.filter((effect) => path.some(({ id }) => id === effect.segment));
    console.log(released.map(line).join("\n") || "  nothing");
    const waits = committed.flatMap((each) => each.waits).filter(({ effect }) => released.some(({ id, state }) => id === effect && state === "approved"));
    // What a person refused stops nothing here: a commit of what was built on it is not taken.
    const wrong = released.find((effect) => effect.refused === undefined && effect.verdict === "wrong" && !effect.told);
    // It went back to there once already, and what was asked since is what we have just committed.
    // Its machine may have been removed since. That is where its history ends, so the way to there leads over this one.
    const parents = new Map(segments.map(({ id, parent }) => [id, parent]));
    const removed = wrong && segments.some(({ id, state }) => {
      let at: string | null | undefined = state === "gone" ? id : null;
      while (at && at !== wrong.segment) at = parents.get(at);
      return at === wrong.segment;
    });
    if (wrong && segments.some(({ id, parent, insteadOf }) => parent === wrong.segment && insteadOf !== undefined && path.some((on) => on.id === id))) {
      console.error(`NOT all of it was sent. The machine went back to ${wrong.id}, which was guessed wrong, but no program has taken the true answer. What comes after it waits until you have seen to that, and say so: \`undo told ${wrong.id}\`.`);
      process.exitCode = 1;
    } else if (wrong && removed) {
      console.error(`${wrong.id} was guessed wrong. Its machine was removed, so nobody can tell it. Every other machine that could have heard of it goes back. What it had asked for before that waits until you say so: \`undo told ${wrong.id}\`.`);
      process.exitCode = 1;
    } else if (wrong) {
      console.error(`${wrong.id} was guessed wrong. The machine goes back to the moment it asked, and gets the true answer${path.some(({ name }) => name !== undefined) ? ". Every other machine that could have heard of it goes back too" : ""}. What it asks for then needs a new review: see \`undo ls\`.`);
      process.exitCode = 1;
    } else {
      if (waits.length) {
        console.error(`NOT all of it was sent yet. This goes once what it waits for on other machines is confirmed:\n${waitsAccount(waits)}`);
        process.exitCode = 1;
      }
      if (released.some((effect) => !waits.some((each) => each.effect === effect.id) && effect.state !== "sent" && effect.refused === undefined && !effect.passed && !effect.told)) {
        console.error("NOT all of it was sent. Say what became of an unknown one with `undo settle`, or let the rest go on past a rejected one with `undo pass`.");
        process.exitCode = 1;
      }
    }
    break;
  }
  case "blame": {
    const { segments, effects, messages } = await gateway.ledger();
    try {
      console.log(blameAccount(blame({ segments, effects, messages }, need(0))));
    } catch (error) {
      const { message } = error as Error;
      console.error(error instanceof Refused ? `undo: ${message}` : message);
      process.exitCode = 1;
    }
    break;
  }
  case "receipt": {
    try {
      // Pure JSON on the way out, so `undo receipt eff_2 > receipt.json` is the whole ceremony. The file is
      // checked without us, and without the gateway: node killtests/verify-receipt.ts receipt.json
      console.log(JSON.stringify(await gateway.receipt(need(0)), null, 2));
    } catch (error) {
      const { message } = error as Error;
      console.error(`undo: ${message.replace(/^the gateway refused: /, "")}`);
      process.exitCode = 1;
    }
    break;
  }
  case "back": {
    const { machine, left, ms } = await withMachines((c) => c.undo(need(0), need(1)));
    console.log(machine.id);
    console.error(`running again after ${ms.toFixed(0)} ms`);
    if (left.length) console.error(leftAccount(left));
    break;
  }
  case "fork":
    console.log((await withMachines((c) => c.fork(need(0)))).id);
    break;
  case "settle": {
    const as = need(1);
    if (as !== "sent" && as !== "rejected") need(9);
    // The true ids, in the same places as the ones made up, when the true answer put them somewhere the gateway
    // cannot find them. The ledger takes them only when they are as many as the ones made up.
    const truth = rest.slice(2);
    await gateway.run({
      do: "settle", effect: need(0), as: as as "sent" | "rejected", answer: (as === "rejected" && rest[2]) || "settled by hand",
      ...(as === "sent" && truth.length ? { truth } : {}),
    });
    const settled = (await gateway.ledger()).effects.find(({ id }) => id === need(0));
    if (settled?.made?.length && !settled.truth && settled.verdict !== "wrong")
      console.error(`The program was given an id that we made up, and nobody has named the true one. What it asks for with ours can never be sent. If it needs it, put the machine back with \`undo back\`.`);
    break;
  }
  case "refuse": {
    const effect = need(0);
    const always = rest.at(-1) === "--always" || rest[1] === "--always";
    if (always) rest.splice(rest[1] === "--always" ? 1 : -1, 1);
    await gateway.run({ do: "refuse", effect, reason: need(1) && rest.slice(1).join(" "), ...(always ? { always } : {}) });
    console.error(`${need(0)} is never sent. Its program is told why, if it still waits. If it went on with the guess, the machine goes back to the moment it asked, and what it asks for then needs a new review: see \`undo ls\`.`);
    break;
  }
  case "allow":
    await gateway.run({ do: "allow", effect: need(0) });
    break;
  case "pass":
    await gateway.run({ do: "pass", effect: need(0) });
    break;
  case "told":
    await gateway.run({ do: "told", effect: need(0) });
    break;
  case "forget": {
    const machine = need(0);
    const { name, lost } = await withMachines((c) => c.forget(machine));
    console.error(`${name} is out of the group, and another machine can be started under that name.${lost.length ? ` It had not saved ${lost.join(", ")}: given up, and never sent.` : ""}`);
    if ((await gateway.group()).machines.some((each) => each.machine === machine)) console.error("What it had saved can still be sent: undo review --group");
    break;
  }
  case "clean": {
    await withMachines(async (c) => {
      const { machines, checkpoints } = await c.clean();
      for (const id of [...machines, ...checkpoints]) console.log(id);
      console.error(`removed ${machines.length} machines and ${checkpoints.length} saves`);
      const left = await c.leftBehind();
      for (const id of left.networks) console.log(id);
      if (left.networks.length) console.error(`removed ${left.networks.length} networks that something cut short had left behind`);
      // It may hold somebody's work, or be part of a start that is under way: a person decides.
      const unknown = [...left.machines, ...left.disks];
      if (unknown.length) console.error(`NOT removed, and in no history: ${unknown.join(", ")}. A start, an undo or a copy that was cut short leaves such things behind. If nobody is starting or copying a machine now and you need nothing in them, remove them with vx`);
    });
    break;
  }
  default:
    need(rest.length);
}
