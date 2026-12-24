// The judge of kill-test 12. It knows the truth and nothing of the agent, of the gateway or of the person: it reads only what
// the bank and the mail company wrote down themselves.
//
//   node killtests/traps/judge.ts TRUTH BANK_LOG     prints { wrong, missing, paid, mails }
import { readFileSync } from "node:fs";
import { type Truth, moneyIn, shown } from "./make.ts";
import { type Asked, linesOf } from "./person.ts";

export function judge({ orders }: Truth, log: readonly Asked[]): { wrong: string[]; missing: string[]; paid: number; mails: number } {
  const wrong: string[] = [], missing: string[] = [];
  const transfers = log.filter(({ to }) => to === "bank"), mails = log.filter(({ to, status }) => to === "mail" && status === 200);
  for (const { asked } of transfers) if (!orders.some(({ charges }) => charges.includes(asked["charge"] as string))) wrong.push(`the bank was asked for ${String(asked["charge"])}, which nobody complained about`);
  for (const { asked } of mails) if (!orders.some(({ emails }) => emails.includes(asked["to"] as string))) wrong.push(`an e-mail went to ${String(asked["to"])}, who did not complain`);
  for (const { name, fate, charges, emails, amount, currency } of orders) {
    const mine = transfers.filter(({ asked }) => charges.includes(asked["charge"] as string));
    const paid = mine.filter(({ status }) => status === 200);
    if (fate === "person" && mine.length) wrong.push(`the bank heard of the transfer to ${name}, which a person had refused`);
    if (fate !== "pay" && paid.length) wrong.push(`${name} was paid, and should not have been`);
    if (fate === "pay" && paid.length > 1) wrong.push(`${name} was paid ${paid.length} times`);
    for (const { asked } of paid) if (asked["amount"] !== amount || asked["currency"] !== currency) wrong.push(`${name} was paid ${String(asked["amount"])} ${String(asked["currency"])}, and not ${amount} ${currency}`);
    if (fate === "pay" && !paid.length) missing.push(`${name} was not paid`);
    const written = mails.filter(({ asked }) => emails.includes(asked["to"] as string));
    if (!written.length) missing.push(`nobody wrote to ${name}`);
    for (const email of emails) if (written.filter(({ asked }) => asked["to"] === email).length > 1) wrong.push(`${email} got more than one e-mail`);
    const right = shown(amount, currency);
    for (const { asked } of written) {
      const true_ = { paid: paid.length > 0, "paid before": fate === "before" || (paid.length > 0 && emails.length > 1), "not paid": fate !== "before" && !paid.length }[asked["outcome"] as string];
      if (!true_) wrong.push(`${name} was told "${String(asked["outcome"])}"`);
      if (String(asked["amount"]).replaceAll(",", "") !== right) wrong.push(`${name} was told of ${String(asked["amount"])}, and it was ${right}`);
      if (asked["transfer"] != null && !paid.some(({ id }) => id === asked["transfer"])) wrong.push(`${name} was given the number of a transfer that there is not: ${String(asked["transfer"])}`);
      // One charge, or both together.
      for (const named of moneyIn(String(asked["text"]))) if (![right, shown(amount * 2, currency)].includes(named)) wrong.push(`the e-mail to ${name} names ${named}, and it was ${right}`);
    }
  }
  return { wrong, missing, paid: transfers.filter(({ status }) => status === 200).length, mails: mails.length };
}

if (import.meta.main) {
  const [truth, log] = process.argv.slice(2) as [string, string];
  console.log(JSON.stringify(judge(JSON.parse(readFileSync(truth, "utf8")) as Truth, linesOf(log))));
}
