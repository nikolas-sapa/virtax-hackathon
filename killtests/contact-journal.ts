// What the second book says, for the kill-tests to compare with what went back (docs/19, src/journal.ts).
//
// The journal is a host service outside every machine; its contacts.jsonl is read off the worker's disk. From it
// alone, without the gateway's ledger, this says which machines could have heard of what a machine knew at a
// moment — the same question that the rewind set answers, answered from the other book.
import { readFileSync } from "node:fs";
import { heardSince, type Contact } from "../src/journal.ts";

const [command, file, ...rest] = process.argv.slice(2);
const contacts: Contact[] = (() => {
  try {
    const text = readFileSync(file!, "utf8");
    // What the journal answers over HTTP is one array; what it keeps is one line to a contact.
    return text.trimStart().startsWith("[") ? JSON.parse(text) as Contact[]
      : text.split("\n").filter((line) => line.trim() !== "").map((line) => JSON.parse(line) as Contact);
  } catch {
    return [];
  }
})();

if (command === "heard") {
  // The names of the machines that could have heard of what `seed` knew at `since`, the seed among them. The last
  // word is the machines of this run, when it is given: the journal keeps what it heard in every run before, and a
  // machine that is gone has no part in this one. What the contacts say is still the journal's alone.
  const [seed, since, machines] = rest;
  const ours = machines === undefined ? undefined : new Set(machines.split(","));
  const mine = ours === undefined ? contacts : contacts.filter(({ machine }) => ours!.has(machine));
  console.log([...heardSince(mine, seed!, Number(since!)).keys()].sort().join(" "));
} else if (command === "machines-of") {
  // The machines that the platform said journalled under this name, in the order that they first did.
  const [name] = rest;
  const seen: string[] = [];
  for (const { as, machine } of contacts) if (as === name && !seen.includes(machine)) seen.push(machine);
  console.log(seen.join(" "));
} else {
  console.error("usage: contact-journal.ts heard FILE SEED SINCE | machines-of FILE NAME");
  process.exit(2);
}
