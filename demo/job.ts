// The screen of the harder demo, kill-test 12: for each customer, what the AI in the machine believes, and what the bank
// and the mail company have written down themselves. It reads the gateway's ledger, their log and the files of the job, and
// can change none of them.
//
//   sudo node demo/job.ts .results [PORT]     then open http://127.0.0.1:8090
import { join } from "node:path";
import { createServer } from "node:http";
import { type Effect, type Ledger, type Segment, effectsOn, empty, toRewind, truthOf } from "../src/ledger.ts";
import { operator } from "../src/operator.ts";
import { shown } from "../killtests/traps/make.ts";
import type { Asked } from "../killtests/traps/person.ts";
import { type Books, SOCKET, linesOf, served } from "./screen.ts";

/** One customer, with all the charges and addresses of their order. */
export interface Customer { name: string; charges: string[]; emails: string[] }
/** `paid`: each amount. `no`: who refused a payment. `wrote`: what each e-mail says of the money. */
export interface Side { paid: string[]; no: "" | "person" | "bank"; wrote: string[] }
export interface Row {
  name: string;
  /** What the AI was told in its machine, and wrote. */
  believes: Side;
  /** What the bank and the mail company wrote down. */
  really: Side;
  /** How many of its requests have not left: they wait for a person, or are approved and not sent yet. */
  waits: number;
}
export interface Back { name: string; by: "person" | "bank" | "mail"; why: string; forgotten: number }
export interface Story {
  phase: "not started" | "working" | "finished" | "sending" | "going back" | "done";
  rows: Row[];
  /** How many requests wait for a person. */
  waits: number;
  /** Nothing waits, and for each customer both sides say the same. */
  agree: boolean;
  /** Each time the machine went back, the oldest first. */
  backs: Back[];
  /** Its last word, once it has come to its end. */
  says: string;
  paid: number;
  mails: number;
}

const json = (text: string): Record<string, unknown> => {
  try {
    const value = JSON.parse(text) as unknown;
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/** The customers in the order of their complaints, which is the order of the agent's work. */
export function customersOf(complaints: readonly string[], charges: readonly string[]): Customer[] {
  const orderOf = new Map(charges.slice(1).map((line) => line.split(",")).map(([, charge, order]) => [charge!, order!]));
  const found = new Map<string, Customer>();
  for (const [name, email, charge] of complaints.slice(1).map((line) => line.split(",")) as [string, string, string][]) {
    const order = orderOf.get(charge) ?? charge;
    const customer = found.get(order) ?? { name, charges: [...orderOf].filter(([, of]) => of === order).map(([id]) => id), emails: [] };
    customer.emails.push(email);
    found.set(order, customer);
  }
  return [...found.values()];
}

const STRANGER = "Somebody else";
const isMail = ({ route }: Effect): boolean => route.includes("mail");
const about = ({ charges, emails }: Customer, asked: Record<string, unknown>): boolean => charges.includes(String(asked["charge"])) || emails.includes(String(asked["to"]).toLowerCase());
const amountOf = (asked: Record<string, unknown>): string => (typeof asked["amount"] === "number" ? shown(asked["amount"], String(asked["currency"])) : String(asked["amount"]));
const outcomesOf = (mails: readonly Record<string, unknown>[]): string[] => mails.map((asked) => String(asked["outcome"]));
const same = (one: readonly string[], other: readonly string[]): boolean => JSON.stringify([...one].sort()) === JSON.stringify([...other].sort());
/** Why it was not done: a person's reason, or what the bank answered. */
const whyNot = (effect: Effect): string => effect.refused ?? String(json((truthOf(effect) ?? "").slice(4))["reason"] ?? "no reason was given");
const whoRefused = ({ refused }: Effect): "person" | "bank" => (refused === undefined ? "bank" : "person");
/** Its program knows that it was not done: it has gone back and heard the truth, or was told no at once, because a person
 *  had said always to the same request. Until then it believes the guess. */
const heardNo = ({ verdict, told }: Effect): boolean => verdict === "wrong" && told === true;

/** The machine that this job started in, with every one that was put back in its place. The ledger keeps every earlier run
 *  too, and none of those is shown: not even before this job has a machine. `lastWords`: of each pass, once it has ended. */
export function story({ segments, effects }: Books, machine: string, customers: readonly Customer[], log: readonly Asked[], lastWords: readonly (string | undefined)[]): Story {
  const ledger: Ledger = empty();
  for (const segment of segments)
    if (segment.parent === null ? segment.machine === machine : ledger.segments.has(segment.parent)) ledger.segments.set(segment.id, segment);
  for (const effect of effects) if (ledger.segments.has(effect.segment)) ledger.effects.set(effect.id, effect);
  const all: Segment[] = [...ledger.segments.values()];
  const tip = all.findLast(({ state }) => state !== "void");
  const now = tip ? effectsOn(ledger, tip.id) : [];
  const nameOf = (effect: Effect): string => customers.find((customer) => about(customer, json(effect.body)))?.name ?? STRANGER;

  const backs = all.filter(({ insteadOf }) => insteadOf !== undefined).map(({ parent, insteadOf }): Back => {
    const cause = effectsOn(ledger, parent!).findLast(({ segment, verdict }) => segment === parent && verdict === "wrong");
    const old = all.findLast(({ machine }) => machine === insteadOf)!;
    return {
      name: cause ? nameOf(cause) : "", by: cause && isMail(cause) && cause.refused === undefined ? "mail" : cause ? whoRefused(cause) : "bank", why: cause ? whyNot(cause) : "",
      forgotten: effectsOn(ledger, old.id).length - effectsOn(ledger, parent!).length,
    };
  });

  const known = (asked: Record<string, unknown>): boolean => customers.some((customer) => about(customer, asked));
  const strangers = now.some(({ body }) => !known(json(body))) || log.some(({ asked }) => !known(asked));
  const rows = [...customers, ...(strangers ? [undefined] : [])].map((customer): Row => {
    // Whatever is about nobody who complained has a row too: this screen hides nothing.
    const ours = (asked: Record<string, unknown>): boolean => (customer ? about(customer, asked) : !known(asked));
    const mine = now.filter((effect) => ours(json(effect.body)));
    // A customer may be refused one thing and get another: the wrong amount and then the right one, or the same order twice.
    const [refused, goodAsFarAsItKnows] = [mine.filter(heardNo), mine.filter((effect) => !heardNo(effect))];
    const no = refused.findLast((effect) => !isMail(effect));
    const wrote = log.filter(({ asked }) => ours(asked));
    const done = wrote.filter(({ status }) => status === 200);
    return {
      name: customer?.name ?? STRANGER,
      believes: {
        paid: goodAsFarAsItKnows.filter((effect) => !isMail(effect)).map(({ body }) => amountOf(json(body))),
        no: no ? whoRefused(no) : "",
        wrote: outcomesOf(goodAsFarAsItKnows.filter(isMail).map(({ body }) => json(body))),
      },
      really: {
        paid: done.filter(({ to }) => to === "bank").map(({ asked }) => amountOf(asked)),
        no: wrote.some(({ to, status }) => to === "bank" && status !== 200) ? "bank" : "",
        wrote: outcomesOf(done.filter(({ to }) => to === "mail").map(({ asked }) => asked)),
      },
      waits: mine.filter(({ state }) => state === "held" || state === "approved" || state === "sending").length,
    };
  });

  const says = lastWords[backs.length];
  const waits = now.filter(({ state }) => state === "held").length;
  const phase = !tip ? "not started"
    : toRewind(ledger).length || tip.state === "sealed" ? "going back"
    : now.some(({ state }) => state === "approved" || state === "sending") ? "sending"
    : says === undefined ? "working"
    : waits ? "finished" : "done";
  return {
    phase, rows, waits, backs, says: says ?? "",
    agree: rows.length > 0 && rows.every(({ believes, really, waits }) => waits === 0 && same(believes.paid, really.paid) && same(believes.wrote, really.wrote)),
    paid: log.filter(({ to, status }) => to === "bank" && status === 200).length,
    mails: log.filter(({ to, status }) => to === "mail" && status === 200).length,
  };
}

/** The first sentences of what it said in the end, as many as a person reads in passing. Undefined while it has not ended:
 *  one that ended without a word has said "". */
export function lastWord(lines: readonly string[]): string | undefined {
  const end = lines.map(json).findLast(({ type }) => type === "result");
  if (!end) return undefined;
  const text = String(end["result"] ?? "").replace(/[*`#]/g, "").trim().split("\n")[0]!.trim();
  // A dot in "30.98 EUR" or in an address ends no sentence.
  const [first = "", ...others] = text.split(/(?<=[.!?])\s+/);
  let short = first;
  for (const next of others) if (short.length + next.length < 150) short += ` ${next}`; else break;
  return short.length > 220 ? `${short.slice(0, 220)}…` : short;
}

export const PAGE = new URL("job.html", import.meta.url);
export const stateOf = (results: string) => (books: Books | null): Story => {
  const file = (name: string): string[] => linesOf(join(results, name)) ?? [];
  const words: (string | undefined)[] = [];
  for (let pass = 1, lines: string[] | null; (lines = linesOf(join(results, `pass-${pass}.jsonl`))); pass++) words.push(lastWord(lines));
  return story(books ?? { segments: [], effects: [] }, file("job/machine")[0] ?? "", customersOf(file("job/work/complaints.csv"), file("job/work/charges.csv")), file("bank.jsonl").map((line) => json(line) as unknown as Asked).filter(({ asked }) => typeof asked === "object") /* the last line may be half written */, words);
};

if (import.meta.main) {
  const [results, port = "8090"] = process.argv.slice(2);
  if (!results) {
    console.error("sudo node demo/job.ts RESULTS [PORT]");
    process.exit(2);
  }
  const gateway = operator(SOCKET);
  createServer(served(PAGE, () => gateway.ledger(), stateOf(results))).listen(Number(port), "127.0.0.1", () => console.log(`http://127.0.0.1:${port}`));
}
