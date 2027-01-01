// A stranger's check of one receipt. It shares no code with what wrote the receipt — no import from src/
// or test/ — so a mistake in the writer cannot be copied here. No gateway, no model, no server: one file,
// one hash, one answer.
//
// What it proves: the bytes the receipt carries are one row of a journal chained the way the store chains
// them, and the digest it claims is the one those bytes make. What it cannot prove: that the digest of the
// row before it was true (only the whole journal says that), that the rows after it were not rewritten, or
// that the site ever received the request.
//
// Usage: node killtests/verify-receipt.ts <receipt.json> [more receipts...]
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const of = ({ record }: { record: { seq: number; event: string; digest: string; after: string } }): string =>
  createHash("sha256").update(`${record.after}\n${record.seq}\n${record.event}`, "utf8").digest("hex");

let failures = 0;
for (const file of process.argv.slice(2)) {
  let said: { effect?: string; state?: string; record?: { seq: number; event: string; digest: string; after: string } };
  try {
    said = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    failures++;
    console.log(`${file}: does not hold a receipt (no JSON in it)`);
    continue;
  }
  const { record } = said;
  if (typeof record?.event !== "string" || typeof record.seq !== "number" || typeof record.digest !== "string" || typeof record.after !== "string") {
    failures++;
    console.log(`${file}: carries no record, or not the whole of one`);
    continue;
  }
  if (record.digest !== of({ record })) {
    failures++;
    console.log(`${file}: INVALID — the bytes it carries do not make the digest it claims. The record was changed after it was written, or it never was one of the journal's rows`);
    continue;
  }
  let asked: { effect?: string } = {};
  try {
    asked = JSON.parse(record.event);
  } catch {
    // A row of the journal is always JSON; a receipt whose record is not was not taken from the journal.
  }
  if (asked.effect !== said.effect) {
    failures++;
    console.log(`${file}: INVALID — the record it carries is not the record of ${said.effect ?? "the effect it names"}`);
    continue;
  }
  console.log(`${file}: valid — ${said.effect ?? "the effect"} (${said.state ?? "state not said"}), journal row ${record.seq}, digest ${record.digest.slice(0, 16)}…`);
}
if (process.argv.length < 3) {
  console.log("usage: node killtests/verify-receipt.ts <receipt.json> [more receipts...]");
  process.exitCode = 1;
} else if (failures > 0) {
  console.log(`${failures} receipt(s) do not hold`);
  process.exitCode = 1;
}
