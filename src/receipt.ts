// One receipt: what a stranger takes away from the journal, and checks without the gateway, without a
// model, and without believing anyone.
//
// The receipt carries the effect's row exactly as the journal holds it — its bytes, its place, the digest
// it carries, and the digest of the row before it — together with the state the ledger said the effect was
// in when the receipt was printed. The chain rule is the store's own (`src/store.ts`): a row's digest is
// sha256 over the digest of the row before it, then the row's place, then the row's own bytes. So anyone
// with the receipt can make that digest again and compare. A row rewritten after the fact no longer makes
// the digest the receipt carries.
//
// What the receipt cannot prove is said in it too: that the digest before it was true (only the whole
// journal says that), and that the site ever received the request (that is #134's reconciliation, and the
// site's own answer).
import type { Effect } from "./ledger.ts";
import type { Store } from "./store.ts";

/** The effect's state at print time, in the words the receipt says. `committed`: a person said yes, which
 *  is the moment a commit releases it — after that it is sending, sent, or unknown. */
const word = ({ state, refused }: Effect): string =>
  refused !== undefined ? "refused" : state === "discarded" ? "undone" : state === "approved" ? "committed" : state;

export interface Receipt {
  readonly receipt: "an undo receipt: one request, as the gateway's hash-chained journal holds it";
  readonly effect: string;
  /** At print time: held, committed, sending, sent, unknown, refused, or undone. It says so honestly, whatever it is. */
  readonly state: string;
  /** A person said no to it, and why. Missing when nobody did. */
  readonly refused?: string;
  /** The row of the journal this effect was asked for in: the thing a stranger checks. */
  readonly record: { readonly seq: number; readonly event: string; readonly digest: string | null; readonly after: string };
  /** The digest the journal's last row carried when the receipt was printed. Checking it needs the whole journal. */
  readonly chain: string | null;
  /** Whether the journal the record came from was chained at all. An old journal is not, and says so. */
  readonly journal: "chained" | "unchained (old format)";
  readonly "how to check": string;
}

export function receiptOf(store: Store, id: string): Receipt | undefined {
  const effect = store.ledger.effects.get(id);
  const record = store.row(id);
  if (effect === undefined || record === undefined) return undefined;
  return {
    receipt: "an undo receipt: one request, as the gateway's hash-chained journal holds it",
    effect: effect.id,
    state: word(effect),
    ...(effect.refused === undefined ? {} : { refused: effect.refused }),
    record,
    chain: store.head,
    journal: store.chain,
    "how to check":
      "sha256 over these bytes, compare. Run: node killtests/verify-receipt.ts this-file.json — or make the digest yourself, " +
      "the way the store made it: sha256(record.after + \"\\n\" + record.seq + \"\\n\" + record.event). If it equals record.digest, " +
      "these exact bytes were one row of a journal chained this way, and the row's digest is the one the journal carried at that place.",
  };
}
