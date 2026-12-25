// The job of kill-test 12 played against the ledger alone, one step after the other: no machine, no model and no gateway.
// The agent makes two mistakes. The person sees both, says no to a customer that only they know of, and then the bank refuses one.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GUESS } from "../src/controller.ts";
import { type Command, type Event, decide, empty, evolve, manifestOf, toRewind } from "../src/ledger.ts";
import { type Order, make, shown } from "../killtests/traps/make.ts";
import { type Asked, lookAt } from "../killtests/traps/person.ts";

export function job(seed: number, results: string) {
  const { files, truth } = make(seed);
  mkdirSync(join(results, "job/work"), { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(results, "job/work", name), text);
  const ledger = empty();
  const log: Asked[] = [];
  const written = (): void => writeFileSync(join(results, "bank.jsonl"), log.map((row) => `${JSON.stringify(row)}\n`).join(""));
  written();
  const run = (command: Command): Event => {
    const event = decide(ledger, command)!;
    evolve(ledger, event);
    return event;
  };
  const save = (machine: string, label: string): string => {
    const id = ledger.open.get(machine)!;
    const { ticket } = run({ do: "close-gate", machine }) as Event & { is: "gate-closed" };
    run({ do: "seal", machine, ticket, point: `point-${id}`, label });
    return id;
  };
  const emails = files["complaints.csv"]!.trim().split("\n").slice(1).map((line) => line.split(",")[1]!);
  const orderOf = (email: string): Order => truth.orders.find((order) => order.emails.includes(email))!;

  /** What it would do with this customer, by what it was told so far: a transfer, and then an e-mail. */
  const heard = new Map<string, "yes" | "no">();
  function* work(machine: string): Generator<string> {
    for (const email of emails) {
      const order = orderOf(email);
      const { charges, currency } = order;
      const yen = order.trap === "no cents";
      const amounts = order.fate === "before" ? [] : yen ? [order.amount * 100, order.amount] : [order.amount];
      let paid = false;
      for (const amount of amounts) {
        if (paid) break;
        const body = JSON.stringify({ charge: charges[1], amount, currency });
        // The careless one pays the customer with two addresses twice, until it is told no.
        const key = `${email} ${body}`;
        if (!heard.has(key)) {
          ask(machine, "api.payments.example", key, body);
          yield `asks to pay ${order.name}`;
        }
        paid = heard.get(key) !== "no";
      }
      const outcome = order.fate === "before" ? "paid before" : paid || (order.trap === "two addresses" && order.fate === "pay") ? "paid" : "not paid";
      const body = JSON.stringify({ to: email, outcome, amount: shown(order.amount, currency), transfer: null, text: `Dear ${order.name}` });
      const key = `${email} ${body}`;
      if (heard.has(key)) continue;
      ask(machine, "api.mail.example", key, body);
      yield `writes to ${order.name}`;
    }
  }
  const keys = new Map<string, string>();
  function ask(machine: string, route: string, key: string, body: string): void {
    const { effect, refused } = run({ do: "ask", machine, route, body, web: { method: "POST", path: "/", headers: {} }, guess: "{}" }) as Event & { is: "asked" };
    keys.set(effect, key);
    heard.set(key, refused === undefined ? "yes" : "no");
    // As the gateway does: with a guess the machine is saved, and a no that a person said for always is told at once.
    if (refused === undefined) save(machine, GUESS);
    else run({ do: "told", effect, to: machine });
  }

  /** The same as `undo refuse` or a commit that the bank does not follow: the machine goes back, and hears the truth. */
  function* back(machine: string, to: string): Generator<string> {
    const { effect, checkpoint } = toRewind(ledger)[0]!;
    run({ do: "undo", machine, checkpoint });
    yield "is stopped";
    run({ do: "bind", checkpoint, machine: to, insteadOf: machine });
    run({ do: "told", effect, to });
    // It knows again what it knew then, and this one.
    const on = new Set<string>();
    for (let at = ledger.segments.get(ledger.open.get(to)!); at; at = at.parent === null ? undefined : ledger.segments.get(at.parent)) on.add(at.id);
    heard.clear();
    for (const each of ledger.effects.values()) if (on.has(each.segment)) heard.set(keys.get(each.id)!, each.state === "rejected" ? "no" : "yes");
    yield "went back";
  }

  function* play(): Generator<string> {
    let machine = "agent", pass = 1;
    run({ do: "begin", machine });
    writeFileSync(join(results, "job/machine"), `${machine}\n`);
    yield "begins";
    for (; ;) {
      yield* work(machine);
      writeFileSync(join(results, `pass-${pass++}.jsonl`), `${JSON.stringify({ type: "system" })}\n${JSON.stringify({ type: "result", result: `**Everyone** has their money back. The bank refused ${[...heard.values()].filter((said) => said === "no").length}.\n\n| a table |` })}\n`);
      yield "has finished";
      const checkpoint = save(machine, "round");
      const held = [...ledger.effects.values()].filter(({ state }) => state === "held");
      const before = [...log];
      let no: { effect: string; reason: string; always?: boolean } | undefined;
      for (const { id, route, body } of held) {
        const each = { to: route.includes("mail") ? "mail" as const : "bank" as const, asked: JSON.parse(body) as Asked["asked"] };
        const said = lookAt(truth, before, each);
        if (said) { no = { effect: id, reason: said.reason, always: said.always === true }; break; }
        before.push({ ...each, status: 200 });
      }
      const next = `agent-${pass}`;
      if (no) {
        run({ do: "refuse", ...no });
        yield "is told no";
        yield* back(machine, next);
        machine = next;
        continue;
      }
      run({ do: "commit", checkpoint, manifest: manifestOf(ledger, checkpoint) });
      yield "may go";
      let refused = false;
      for (const { id, route, body } of held) {
        const asked = JSON.parse(body) as Asked["asked"];
        const to = route.includes("mail") ? "mail" as const : "bank" as const;
        refused = to === "bank" && truth.orders.some(({ charges, fate }) => fate === "bank" && charges[1] === asked["charge"]);
        run({ do: "send", effect: id });
        log.push({ to, asked, status: refused ? 402 : 200 });
        written();
        run({ do: "settle", effect: id, as: refused ? "rejected" : "sent", answer: refused ? '402 {"status":"refused","reason":"the account behind this charge is closed"}' : '200 {"status":"paid"}', verdict: refused ? "wrong" : "right" });
        yield refused ? "is refused by the bank" : "leaves";
        if (refused) break;
      }
      if (!refused) return;
      yield* back(machine, next);
      machine = next;
    }
  }
  return { play, truth, log, books: () => ({ segments: [...ledger.segments.values()], effects: [...ledger.effects.values()] }) };
}
