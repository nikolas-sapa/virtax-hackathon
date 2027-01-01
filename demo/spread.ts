// The screen of the demo with four machines, kill-test 15: for each order a row, for each machine what it believes of that
// order, and beside it what the companies outside have written down. When a person has picked the payment that the bank will
// refuse, it shows how far that has spread, by the same rule that puts the machines back.
//
// It reads the gateway's ledger, the companies' log and the files of the test, and can change none of them.
//
//   sudo node demo/spread.ts .results [PORT]     then open http://127.0.0.1:8090
import { join } from "node:path";
import { createServer } from "node:http";
import { type Effect, type Ledger, type Segment, effectsOn, empty, path, toRewind } from "../src/ledger.ts";
import { type Operator, operator } from "../src/operator.ts";
import type { Row as Written } from "../killtests/pick/companies.ts";
import { MACHINES, type Name, type Order, orders } from "../killtests/pick/orders.ts";
import { lastWord } from "./job.ts";
import { SOCKET, linesOf, served } from "./screen.ts";

/** All that this screen asks the gateway for. `save`: machines in which a program waits until they are saved. */
export type Books = Awaited<ReturnType<Operator["ledger"]>> & { save: readonly string[] };

/** What a machine believes of an order. */
export interface Belief {
  is: "paid" | "refused" | "acted";
  /** Built on the payment that the bank will refuse, or has: `it` is of that order, `after` came after it was heard. */
  false?: "it" | "after";
  /** What it asked for has left, or the bank has confirmed it. */
  sure: boolean;
}
export interface Column {
  name: Name;
  /** `gone`: undone, and the one that takes its place does not run yet. `removed`: by somebody, and none takes its place. */
  now: "running" | "saving" | "going back" | "gone" | "removed";
  /** It could have heard of the payment that the bank will refuse. */
  reached: boolean;
  /** How often it went back, and ran again. */
  backs: number;
}
export interface Line extends Pick<Order, "order" | "customer" | "what" | "euros"> {
  cells: (Belief | null)[];
  bank: "" | "paid" | "refused";
  /** Who else outside has been asked for this order. */
  others: Written["to"][];
}
export interface Story {
  phase: "not started" | "working" | "finished" | "picked" | "sending" | "going back" | "again" | "finished again" | "done";
  columns: Column[];
  lines: Line[];
  /** The order that a person picked. */
  picked: number | null;
  /** How many requests wait for a person. */
  waits: number;
  /** Nothing waits, and every machine believes what the companies have written down. */
  agree: boolean;
  says: string;
}

const json = (text: string): Record<string, unknown> => {
  try {
    const value = JSON.parse(text) as unknown;
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};
const orderOf = (asked: Record<string, unknown>): number => Number(asked["order"]);
/** Its program has heard the truth: see demo/job.ts. */
const heardNo = ({ verdict, told }: Effect): boolean => verdict === "wrong" && told === true;
/** The company that each machine but the shop asks for something once it has heard of an order. */
const ASKS: Record<Exclude<Name, "shop">, Written["to"]> = { warehouse: "courier", buyer: "factory", workshop: "mail" };

/** `hosts`: what the group calls the four. `ends`: the AI's last word of each time that it came to its end. */
export function story(books: Books, hosts: Partial<Record<Name, string>>, log: readonly Written[], picked: number | null, ends: readonly string[]): Story {
  const ledger: Ledger = empty();
  for (const segment of books.segments) ledger.segments.set(segment.id, segment);
  for (const effect of books.effects) ledger.effects.set(effect.id, effect);
  // What they said is not for this screen: the ledger tells only who spoke to whom, and at which address.
  for (const message of books.messages) ledger.messages.set(message.id, { ...message, key: "", body: "" });
  const about = new Map(books.messages.map(({ id, path }) => [id, Number(path?.split("/").at(-1))]));
  for (const reply of books.replies) ledger.replies.set(reply.id, { ...reply, answer: "" });

  const all = [...ledger.segments.values()];
  const lineOf = (name: Name): Segment[] => {
    // One that was removed may have had the name before.
    const first = all.findLast((segment) => hosts[name] !== undefined && segment.name === hosts[name]);
    const latest = first && all.findLast(({ id }) => path(ledger, id)[0] === first);
    return latest ? path(ledger, latest.id) : [];
  };
  const wayOf = new Map(MACHINES.map((name) => [name, lineOf(name)]));
  const shop = wayOf.get("shop")!;
  const charges = shop.length ? effectsOn(ledger, shop.at(-1)!.id).filter(({ route }) => route.includes("payments")) : [];

  // Who must go back once the bank has said no is asked of the ledger itself, as if it had. That no is not known yet.
  // The shop may have heard the truth while others have yet to go back.
  const no = charges.find((effect) => orderOf(json(effect.body)) === picked);
  const owed = new Map<string, string>();
  if (no) {
    const would: Ledger = { ...ledger, effects: new Map(ledger.effects).set(no.id, { ...no, verdict: "wrong" }) };
    for (const { name, checkpoint } of toRewind(would)) if (name !== undefined) owed.set(name, checkpoint);
  }
  const really = new Set(toRewind(ledger).flatMap(({ name }) => (name === undefined ? [] : [name])));

  const columns = MACHINES.map((name): Column => {
    const way = wayOf.get(name)!, last = way.at(-1), host = hosts[name] ?? "";
    const put = way.filter(({ insteadOf }) => insteadOf !== undefined);
    // The ledger has the new machine before it runs. That it does is written down on its own.
    const gone = last?.state === "void" || put.some(({ restored }) => !restored);
    return {
      name,
      now: last?.state === "gone" ? "removed" : gone ? "gone" : really.has(host) ? "going back" : last && books.save.includes(last.machine) ? "saving" : "running",
      reached: owed.has(host) || gone,
      backs: put.filter(({ restored }) => restored).length,
    };
  });

  const beliefOf = (name: Name, order: number): Belief | null => {
    const way = wayOf.get(name)!;
    // What was undone is forgotten, also while no other machine is there yet.
    const kept = way.filter(({ state }) => state !== "void");
    if (!kept.length) return null;
    const mine = effectsOn(ledger, kept.at(-1)!.id).filter((effect) => orderOf(json(effect.body)) === order);
    const falseIn = (segment: string): Pick<Belief, "false"> => {
      const from = way.findIndex(({ id }) => id === owed.get(hosts[name] ?? ""));
      // A guess is asked for in the segment that the save closes, and believed from there on.
      const at = way.findIndex(({ id }) => id === segment);
      return from >= 0 && at > from ? { false: order === picked ? "it" : "after" } : {};
    };
    if (name === "shop") {
      const charge = mine.findLast(({ route }) => route.includes("payments"));
      // While the machine waits to be saved, its program has not been told anything.
      if (!charge || ledger.segments.get(charge.segment)!.state === "open") return null;
      if (heardNo(charge)) return { is: "refused", sure: true };
      // Once it has gone back, it asks again and waits: it has forgotten the one answer, and has not heard the other yet.
      if (charge === no) return owed.has(hosts[name] ?? "") && way.at(-1)!.state !== "void" ? { is: "paid", sure: false, false: "it" } : null;
      return { is: "paid", sure: charge.state === "sent", ...falseIn(charge.segment) };
    }
    const segment = kept.find(({ heard = [] }) => heard.some((what) => about.get(what) === order));
    return segment ? { is: "acted", sure: mine.length > 0 && mine.every(({ state }) => state === "sent"), ...falseIn(segment.id) } : null;
  };
  const lines = orders.map(({ order, customer, what, euros }): Line => {
    const wrote = log.filter(({ asked }) => orderOf(asked) === order);
    const bank = wrote.findLast(({ to }) => to === "bank");
    return {
      order, customer, what, euros,
      cells: MACHINES.map((name) => beliefOf(name, order)),
      bank: !bank ? "" : bank.status === 200 ? "paid" : "refused",
      others: (["courier", "factory", "mail"] as const).filter((who) => wrote.some(({ to, status }) => to === who && status === 200)),
    };
  });

  const now = [...new Set([...wayOf.values()].flatMap((way) => { const kept = way.filter(({ state }) => state !== "void"); return kept.length ? effectsOn(ledger, kept.at(-1)!.id) : []; }))];
  const waits = now.filter(({ state }) => state === "held").length;
  const wentBack = columns.some(({ backs }) => backs > 0);
  const over = ends.length > (columns[0]!.backs || 0);
  const phase: Story["phase"] = !shop.length ? "not started"
    : columns.some(({ now }) => now === "going back" || now === "gone") ? "going back"
    : now.some(({ state }) => state === "approved" || state === "sending") ? "sending"
    : !over ? (wentBack ? "again" : "working")
    : !waits ? "done" : wentBack ? "finished again" : picked === null ? "finished" : "picked";
  return {
    phase, columns, lines, picked, waits, says: over ? ends.at(-1)! : "",
    agree: waits === 0 && lines.every(({ cells: [charged, ...others], bank, others: asked }) =>
      charged?.is === (bank || undefined) && others.every((cell, at) => (cell !== null) === asked.includes(ASKS[MACHINES[at + 1] as Exclude<Name, "shop">]))),
  };
}

export const PAGE = new URL("spread.html", import.meta.url);
export const stateOf = (results: string) => (books: Books | null): Story => {
  const file = (name: string): string[] => linesOf(join(results, name)) ?? [];
  const ends: string[] = [];
  for (let pass = 1, lines: string[] | null; (lines = linesOf(join(results, `pick/pass-${pass}.jsonl`))); pass++) ends.push(lastWord(lines) ?? "");
  const log = file("bank.jsonl").map((line) => json(line) as unknown as Written).filter(({ asked }) => typeof asked === "object"); // the last line may be half written
  const picked = Number(file("bank.jsonl.refuse")[0]) || null;
  return story(books ?? { segments: [], effects: [], messages: [], replies: [], save: [] }, json(file("pick/hosts").join("")), log, picked, ends);
};

if (import.meta.main) {
  const [results, port = "8090"] = process.argv.slice(2);
  if (!results) {
    console.error("sudo node demo/spread.ts RESULTS [PORT]");
    process.exit(2);
  }
  const gateway = operator(SOCKET);
  const books = async (): Promise<Books> => {
    const [ledger, { save }] = await Promise.all([gateway.ledger(), gateway.guesses()]);
    return { ...ledger, save };
  };
  createServer(served(PAGE, books, stateOf(results))).listen(Number(port), "127.0.0.1", () => console.log(`http://127.0.0.1:${port}`));
}
