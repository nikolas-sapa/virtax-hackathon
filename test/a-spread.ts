// Kill-test 15 played against the ledger alone, one step after the other: no machine, no model and no gateway. The ledger says who
// has to be saved, who has to go back and what may leave; this only does what it says, and writes the files that the screen reads.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GUESS } from "../src/controller.ts";
import { type Command, type Event, decide, empty, evolve, groupNow, manifestOf, nextToSend, path, toGive, toRewind, toSave } from "../src/ledger.ts";
import type { Books } from "../demo/spread.ts";
import type { Row } from "../killtests/pick/companies.ts";
import { MACHINES, type Name, orders } from "../killtests/pick/orders.ts";

const GUESSED = '{"status":"paid"}';
const TO: Record<string, Row["to"]> = { "api.payments.example": "bank", "api.shipping.example": "courier", "api.factory.example": "factory", "api.mail.example": "mail" };

export function spread(pick: number, results: string) {
  mkdirSync(join(results, "pick"), { recursive: true });
  for (const file of ["bank.jsonl.refuse", "pick/pass-1.jsonl", "pick/pass-2.jsonl"]) rmSync(join(results, file), { force: true });
  const ledger = empty();
  const log: Row[] = [];
  const written = (): void => writeFileSync(join(results, "bank.jsonl"), log.map((row) => `${JSON.stringify(row)}\n`).join(""));
  written();
  const run = (command: Command): Event => {
    const event = decide(ledger, command)!;
    evolve(ledger, event);
    return event;
  };
  const now: Record<Name, string> = { shop: "shop", warehouse: "warehouse", buyer: "buyer", workshop: "workshop" };
  const save = (machine: string, label: string): void => {
    const { ticket } = run({ do: "close-gate", machine }) as Event & { is: "gate-closed" };
    run({ do: "seal", machine, ticket, point: `point-${ledger.open.get(machine)!}`, label });
  };
  const ask = (name: Name, route: string, body: object, guess?: string): string =>
    (run({ do: "ask", machine: now[name], route, body: JSON.stringify(body), web: { method: "POST", path: "/v1", headers: {} }, ...(guess ? { guess } : {}) }) as Event & { is: "asked" }).effect;
  /** What a machine is to hear, with a save before it when it brings a guess. */
  const hear = (name: Name): void => {
    if (toGive(ledger, now[name]).withSave.length) save(now[name], GUESS);
    for (const what of toGive(ledger, now[name]).now) run({ do: "give", machine: now[name], what });
  };
  let calls = 0;
  function* tell(from: Name, to: Name, address: string, does: () => Generator<string>): Generator<string> {
    const { message } = run({ do: "post", machine: now[from], key: `call-${++calls}`, to: `${to}.internal`, body: "", web: { method: "POST", path: address, headers: {} } }) as Event & { is: "posted" };
    yield `${from} speaks to ${to}`;
    hear(to);
    yield `${to} has heard`;
    yield* does();
    run({ do: "reply", machine: now[to], message, answer: "{}" });
    hear(from);
  }

  function* shop(refused?: number): Generator<string> {
    for (const { order, customer, what, euros, by } of orders) {
      if (refused !== undefined && order < refused) continue;
      if (order !== refused) {
        ask("shop", "api.payments.example", { order, customer, euros }, GUESSED);
        yield `shop waits for ${order}`;
        save(now.shop, GUESS);
        yield `shop was told of ${order}`;
        yield* tell("shop", by, `/sold/${order}`, function* () {
          ask(by, by === "warehouse" ? "api.shipping.example" : "api.mail.example", { order, what });
          if (what === "city bicycle") yield* tell("warehouse", "buyer", `/needed/${order}`, function* () { ask("buyer", "api.factory.example", { order, what }); });
        });
      }
    }
    writeFileSync(join(results, `pick/pass-${refused === undefined ? 1 : 2}.jsonl`), `${JSON.stringify({ type: "result", result: "The orders are done." })}\n`);
    yield "the AI has finished";
  }

  function* yes(): Generator<string> {
    for (const { machine, unsaved } of groupNow(ledger)) if (unsaved.length) save(machine, "yes");
    for (const { checkpoint } of groupNow(ledger)) if (checkpoint !== undefined) run({ do: "commit", checkpoint, manifest: manifestOf(ledger, checkpoint) });
    yield "a person said yes";
    for (let next = nextToSend(ledger); next; next = nextToSend(ledger)) {
      run({ do: "send", effect: next.id });
      const to = TO[next.route]!, asked = JSON.parse(next.body) as Row["asked"];
      const no = to === "bank" && asked.order === pick;
      log.push({ to, again: false, asked, status: no ? 402 : 200 });
      written();
      run({ do: "settle", effect: next.id, as: no ? "rejected" : "sent", answer: no ? '402 {"status":"refused"}' : `200 ${GUESSED}`, ...(to === "bank" ? { verdict: no ? "wrong" as const : "right" as const } : {}) });
      yield no ? "the bank said no" : `${to} got ${asked.order}`;
    }
  }

  function* goBack(): Generator<string> {
    const wrong = toRewind(ledger)[0]!.effect;
    for (let back = toRewind(ledger)[0]; back; back = toRewind(ledger)[0]) {
      const name = back.name!.replace(".internal", "") as Name, [old] = back.machines as [string];
      run({ do: "undo", machine: old, checkpoint: back.checkpoint });
      yield `${name} is gone`;
      now[name] = `${old}-again`;
      run({ do: "bind", checkpoint: back.checkpoint, machine: now[name], insteadOf: old });
      // virtax has made it, and it does not run yet.
      yield `${name} is starting`;
      // It is told as soon as it runs, while others may still have to go.
      if (name === "shop") run({ do: "told", effect: wrong, to: now.shop });
      if (name === "shop") yield "the AI was told the truth";
      run({ do: "restored", machine: now[name] });
      yield `${name} is back`;
    }
  }

  function* play(): Generator<string> {
    for (const name of MACHINES) run({ do: "begin", machine: name, name: `${name}.internal` });
    writeFileSync(join(results, "pick/hosts"), JSON.stringify(Object.fromEntries(MACHINES.map((name) => [name, `${name}.internal`])), null, 2));
    yield "the four are there";
    yield* shop();
    writeFileSync(join(results, "bank.jsonl.refuse"), `${pick}\n`);
    yield "a person has picked";
    yield* yes();
    yield* goBack();
    yield* shop(pick);
    yield* yes();
    yield "done";
  }
  const books = (): Books => ({
    segments: [...ledger.segments.values()], effects: [...ledger.effects.values()],
    // As the gateway gives them to an operator: without a word of what was said.
    messages: [...ledger.messages.values()].map(({ id, segment, to, web }) => ({ id, segment, to, method: web!.method, path: web!.path })),
    replies: [...ledger.replies.values()].map(({ id, segment, message }) => ({ id, segment, message })),
    save: toSave(ledger),
  });
  /** How often each was put back. */
  const backs = (): number[] => MACHINES.map((name) => path(ledger, ledger.open.get(now[name])!).filter(({ insteadOf }) => insteadOf).length);
  return { play, books, log, backs, ledger };
}
