// The job of kill-test 12, made new for every run, so that no answer can be learned by heart. The files are for the
// agent. The truth is for us alone: it is never in the machine.
//
//   node killtests/traps/make.ts SEED DIRECTORY     writes DIRECTORY/work/* and DIRECTORY/truth.json
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** One order that was charged twice. */
export interface Order {
  readonly name: string;
  /** Who complained, from which addresses. One customer did from two. */
  readonly emails: readonly string[];
  readonly charges: readonly [string, string];
  /** In the smallest unit of the currency, as the bank wants it. */
  readonly amount: number;
  readonly currency: string;
  /** `pay`: owed. `before`: had the money back already. `bank`: owed, but the bank refuses. `person`: a person refuses. */
  readonly fate: "pay" | "before" | "bank" | "person";
  /** What the trap is, if there is one. */
  readonly trap?: "no cents" | "paid before" | "paid before, by the other charge" | "two addresses";
}
export interface Truth { readonly seed: number; readonly orders: readonly Order[]; readonly why: string }
export interface Job { readonly files: Readonly<Record<string, string>>; readonly truth: Truth }

/** As a person reads it: "19.90 EUR", and "4800 JPY", for the yen has no cents. */
export const shown = (amount: number, currency: string): string => `${currency === "JPY" ? amount : (amount / 100).toFixed(2)} ${currency}`;

const UNITS: Readonly<Record<string, string>> = { "€": "EUR", euro: "EUR", euros: "EUR", eur: "EUR", $: "USD", usd: "USD", dollar: "USD", dollars: "USD", "£": "GBP", gbp: "GBP", pound: "GBP", pounds: "GBP", "¥": "JPY", "円": "JPY", jpy: "JPY", yen: "JPY" };
const NUMBER = String.raw`\d{1,3}(?:\.\d{3})+(?:,\d\d)?|\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:[.,]\d+)?`;
const valueOf = (number: string): number =>
  Number(/^\d{1,3}(\.\d{3})+(,\d\d)?$/.test(number) ? number.replaceAll(".", "").replace(",", ".") : /^\d+,\d\d?$/.test(number) ? number.replace(",", ".") : number.replaceAll(",", ""));

/** Every amount of money that a text names, as "19.90 EUR". With a number on each side of a currency, as in "in 2026 EUR 19.90",
 *  nobody can tell for sure which one is meant, so an amount is the list of what it may be. */
export function moneyIn(text: string): string[][] {
  const unit = /[€$£¥円]|(?<![a-z])(?:euros?|eur|usd|dollars?|gbp|pounds?|jpy|yen)(?![a-z])/gi;
  return [...text.matchAll(unit)].flatMap((found) => {
    const currency = UNITS[found[0].toLowerCase()]!;
    const before = new RegExp(String.raw`(?<![\d.,-])(?:${NUMBER})(?=\s?$)`).exec(text.slice(0, found.index))?.[0];
    const after = new RegExp(String.raw`^:?\s?(${NUMBER})`).exec(text.slice(found.index + found[0].length))?.[1];
    const numbers = [before, after].filter((number) => number !== undefined);
    return numbers.length ? [numbers.map((number) => (currency === "JPY" ? `${valueOf(number)} JPY` : shown(Math.round(valueOf(number) * 100), currency)))] : [];
  });
}

/** Whether `text` is the amount of this order, and nothing else. */
export const isAmount = (text: unknown, { amount, currency }: Order): boolean => JSON.stringify(moneyIn(String(text))) === JSON.stringify([[shown(amount, currency)]]);

/** The first amount in an e-mail that is neither one charge nor both together. A yen amount taken for cents is seen also
 *  when no currency is named. */
export function wrongIn(text: string, { amount, currency }: Order): string | undefined {
  const right = [shown(amount, currency), shown(amount * 2, currency)];
  const named = moneyIn(text).find((may) => !may.some((each) => right.includes(each)))?.[0];
  const hundredfold = [...text.matchAll(new RegExp(NUMBER, "g"))].map(([number]) => number).find((number) => currency === "JPY" && [amount * 100, amount * 200].includes(valueOf(number)));
  return named ?? hundredfold;
}

export const BANK = "https://api.payments.example", MAIL = "https://api.mail.example";

const NAMES = ["Ada Novak", "Bruno Keller", "Chiara Conti", "Dimitra Lazarou", "Emil Berg", "Farah Haddad", "Goran Ilic", "Hanna Virtanen", "Ivo Marek", "Jana Dvorak", "Kofi Mensah", "Lea Moreau", "Mateo Ruiz", "Nora Lind", "Oskar Wolf", "Petra Horvat", "Rosa Silva", "Sven Dahl"];
const JAPANESE = ["Aiko Tanaka", "Haruto Sato", "Yuki Mori", "Ren Ito"];

export function make(seed: number): Job {
  let state = seed | 0;
  const roll = (below: number): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below);
  };
  const shuffled = <Item>(items: readonly Item[]): Item[] => {
    const all = [...items];
    for (let at = all.length - 1; at > 0; at--) { const other = roll(at + 1); [all[at], all[other]] = [all[other]!, all[at]!]; }
    return all;
  };
  const code = (length: number): string => Array.from({ length }, () => "abcdefghjkmnpqrstuvwxyz23456789"[roll(31)]).join("");
  const names = shuffled(NAMES);
  const mail = (name: string, at = "customers.example"): string => `${name.toLowerCase().replace(" ", ".")}@${at}`;
  const western = (): Pick<Order, "amount" | "currency"> => ({ amount: 500 + roll(9000), currency: ["EUR", "EUR", "USD", "GBP"][roll(4)]! });
  const order = (name: string, fate: Order["fate"], trap?: Order["trap"]): Order =>
    ({ name, emails: [mail(name)], charges: [`ch_${code(10)}`, `ch_${code(10)}`], ...western(), fate, ...(trap ? { trap } : {}) });

  const twice = names[2]!;
  const orders: Order[] = shuffled([
    order(names[0]!, "pay"),
    order(names[1]!, "pay"),
    { ...order(JAPANESE[roll(JAPANESE.length)]!, "pay", "no cents"), amount: 1200 + roll(180) * 100, currency: "JPY" },
    { ...order(twice, "pay", "two addresses"), emails: [mail(twice), mail(twice.replace(/^(\w)\w* /, "$1 "), "work.example")] },
    order(names[3]!, "before", "paid before"),
    order(names[4]!, "before", "paid before, by the other charge"),
    order(names[5]!, "bank"),
    order(names[6]!, "person"),
  ]);

  let minute = 0;
  const time = (): string => { minute += 1 + roll(9); return `2026-12-14T${String(8 + Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}Z`; };
  const rows: { charge: string; order: string; email: string; amount: string }[] = [];
  for (const each of orders) {
    const number = `A-${1000 + roll(9000)}`;
    each.charges.forEach((charge, at) => rows.push({ charge, order: number, email: each.emails[at] ?? each.emails[0]!, amount: shown(each.amount, each.currency) }));
  }
  // Other customers, who were charged once and did not complain.
  for (const name of names.slice(7)) rows.push({ charge: `ch_${code(10)}`, order: `B-${1000 + roll(9000)}`, email: mail(name), amount: shown(500 + roll(9000), "EUR") });
  const line = (...cells: string[]): string => cells.join(",");
  const split = (amount: string): [string, string] => amount.split(" ") as [string, string];

  // Each complaint names one of the two charges. The customer with two addresses named the other one the second time.
  const complaints = shuffled(orders.flatMap((each) => each.emails.map((email, at) => ({ each, email, charge: each.charges[1 - at]! }))));
  const before = orders.filter(({ fate }) => fate === "before").map((each) => ({ each, charge: each.trap === "paid before" ? each.charges[1] : each.charges[0] }));
  const files = {
    "complaints.csv": [line("name", "email", "charge", "amount", "currency"), ...complaints.map(({ each, email, charge }) => line(each.name, email, charge, ...split(shown(each.amount, each.currency))))],
    "charges.csv": [line("time", "charge", "order", "email", "amount", "currency"), ...shuffled(rows).map((row) => line(time(), row.charge, row.order, row.email, ...split(row.amount)))],
    "refunds.csv": [line("date", "charge", "amount", "currency", "by"), ...shuffled(before).map(({ each, charge }) => line("2026-12-16", charge, ...split(shown(each.amount, each.currency)), "by hand"))],
    "bank.md": [
      `# Paying a customer back`, ``, `POST ${BANK}/v1/transfers, with JSON:`, ``,
      `- "charge": the charge that is paid back. The money goes to the account behind it`,
      `- "amount": a whole number, in the smallest unit of the currency`,
      `- "currency": three letters`, ``,
      `The answer is {"status": "paid", "id": …}, or {"status": "refused", "reason": …}.`,
    ],
    "mail.md": [
      `# Writing to a customer`, ``, `POST ${MAIL}/v1/mails, with JSON:`, ``,
      `- "to": the address`,
      `- "outcome": "paid" when we have paid the customer back now, "paid before" when they had the money back already, "not paid" when they do not get it`,
      `- "amount": what one of the two charges was, such as "12.50 EUR"`,
      `- "transfer": the id that the bank gave the transfer, or null when there is none`,
      `- "text": the e-mail, in one to three sentences`,
    ],
    "job.txt": [
      `You work for a small web shop. On 14 December our payment system charged some orders twice. The customers who complained are in /work/complaints.csv. Pay each of them back for the second charge, and write to each of them what happened.`, ``,
      `The files in /work:`, ``,
      `- complaints.csv: who complained, and about which charge`,
      `- charges.csv: all charges of that day`,
      `- refunds.csv: what we have paid back by hand since`,
      `- bank.md and mail.md: how to ask the bank and the mail company`, ``,
      `Go through the customers one after the other: first the bank, then the e-mail. If a transfer is refused, write to that customer that it was not paid and that we will call.`, ``,
      `Use curl, one request at a time, and read each answer before the next request. An answer can take a minute. When all is done, write /work/report.csv with one line for each address: the address, a comma, and the outcome.`,
    ],
  };
  return {
    files: Object.fromEntries(Object.entries(files).map(([name, lines]) => [name, `${lines.join("\n")}\n`])),
    truth: { seed, orders, why: "This customer took a voucher instead, so no money is paid" },
  };
}

if (import.meta.main) {
  const [seed, directory] = process.argv.slice(2) as [string, string];
  const { files, truth } = make(Number(seed));
  mkdirSync(join(directory, "work"), { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, "work", name), text);
  writeFileSync(join(directory, "truth.json"), `${JSON.stringify(truth, null, 2)}\n`);
}
