// Keeps the ledger: one row per event, on disk before anyone is told of it.
//
// The rows are hash-chained: each row's digest is taken over its own bytes and the digest of the row before
// it, so the journal is read back with the chain made again from the rows and compared with the digests they
// carry. A row rewritten after the fact is refused at the place it was changed. The chain protects the record's
// integrity, not its secrecy, and a journal rebuilt whole from the start, with a new chain, is not detectable
// here — that is what the n-version verifier watches.
import { createHash } from "node:crypto";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { type Command, type Event, type Ledger, decide, empty, evolve } from "./ledger.ts";

/** The digest of nothing, where the chain starts. */
const SEED = "virtax-genesis";

/** The digest a row carries: the chain so far, then the row's place and its own bytes. */
const chainOf = (prev: string, seq: number, text: string): string =>
  createHash("sha256").update(`${prev}\n${seq}\n${text}`, "utf8").digest("hex");

export class Store {
  readonly ledger: Ledger = empty();
  readonly #db: DatabaseSync;
  readonly #append: StatementSync;
  readonly #changed: () => void;
  #last: string;
  /** Where in the journal each effect was asked for: the receipt hands out that one row. */
  readonly #askedAt = new Map<string, number>();
  /** The digest each row carries, by its place. The receipt needs the one before the effect's row too. */
  readonly #digests = new Map<number, string>();
  /** How many rows carry a digest: the journal is chained once one does. */
  #digestRows = 0;

  constructor(file: string, changed = (): void => {}) {
    this.#changed = changed;
    this.#db = new DatabaseSync(file);
    // FULL: a commit returns once the disk has it. EXCLUSIVE: a second gateway on this file fails at once.
    this.#db.exec("PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL");
    this.#db.exec("CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, event TEXT NOT NULL, digest TEXT)");
    // Journals written before the chain have no digest column. It is added, and their rows are left with none.
    if (!this.#db.prepare("PRAGMA table_info(events)").all().some((column) => String(column.name) === "digest"))
      this.#db.exec("ALTER TABLE events ADD COLUMN digest TEXT");
    // The chain is made again from the rows and compared with the digests they carry. A journal with no digest
    // at all verifies as unchained, with a warning, and the chain begins with the next event written.
    let running = SEED;
    let digests = 0;
    for (const row of this.#db.prepare("SELECT seq, event, digest FROM events ORDER BY seq").iterate() as Iterable<{ seq: number; event: string; digest: string | null }>) {
      running = chainOf(running, Number(row.seq), String(row.event));
      const event = JSON.parse(String(row.event)) as Event;
      // A journal that has begun to be chained does not go back: a row without a digest after a chained one is a break.
      if (row.digest === null && digests > 0) throw new Error(`the journal is broken: entry ${row.seq} carries no digest`);
      if (row.digest !== null) {
        if (row.digest !== running) throw new Error(`the journal is broken: entry ${row.seq} does not hold the digest the rows before it make`);
        digests++;
      }
      if (event.is === "asked") this.#askedAt.set(event.effect, Number(row.seq));
      this.#digests.set(Number(row.seq), running);
      evolve(this.ledger, event);
    }
    this.#digestRows = digests;
    this.#last = running;
    this.#append = this.#db.prepare("INSERT INTO events (seq, event, digest) VALUES (?, ?, ?)");
  }

  /** Decides, writes, then applies. Synchronous, so no two commands ever interleave. */
  run(command: Command): Event | undefined {
    const event = decide(this.ledger, command);
    if (event) {
      this.#last = chainOf(this.#last, this.ledger.count + 1, JSON.stringify(event));
      this.#append.run(this.ledger.count + 1, JSON.stringify(event), this.#last);
      if (event.is === "asked") this.#askedAt.set(event.effect, this.ledger.count + 1);
      this.#digests.set(this.ledger.count + 1, this.#last);
      this.#digestRows++;
      evolve(this.ledger, event);
      this.#changed();
    }
    return event;
  }

  /** All of them or none, also when we are killed: decided on a copy, and written in one transaction. */
  runAll(commands: readonly Command[]): Event[] {
    const copy = structuredClone(this.ledger);
    const events = commands.flatMap((command) => {
      const event = decide(copy, command);
      if (event) evolve(copy, event);
      return event ?? [];
    });
    this.#db.exec("BEGIN");
    try {
      let last = this.#last;
      events.forEach((event, at) => {
        last = chainOf(last, this.ledger.count + 1 + at, JSON.stringify(event));
        this.#append.run(this.ledger.count + 1 + at, JSON.stringify(event), last);
        if (event.is === "asked") this.#askedAt.set(event.effect, this.ledger.count + 1 + at);
        this.#digests.set(this.ledger.count + 1 + at, last);
        this.#digestRows++;
      });
      this.#db.exec("COMMIT");
      this.#last = last;
    } catch (error) {
      // SQLite may have done so itself, as when the disk is full.
      if (this.#db.isTransaction) this.#db.exec("ROLLBACK");
      throw error;
    }
    for (const event of events) evolve(this.ledger, event);
    this.#changed();
    return events;
  }

  /** The digest the journal's last row carries, right now. A receipt says it as the chain stood when it was printed. */
  get head(): string {
    return this.#last;
  }

  /** Whether the journal is chained: it is, once one row carries a digest. One written before the chain says
   *  `unchained (old format)` until the next event is written, which gains its chain. */
  get chain(): "chained" | "unchained (old format)" {
    return this.#digestRows === 0 ? "unchained (old format)" : "chained";
  }

  /** The row of the journal an effect was asked for in, as the disk holds it: its own bytes, the digest it
   *  carries, and the digest of the row before it, which is what its own digest is taken over. */
  row(effect: string): { seq: number; event: string; digest: string | null; after: string } | undefined {
    const seq = this.#askedAt.get(effect);
    if (seq === undefined) return undefined;
    const found = this.#db.prepare("SELECT seq, event, digest FROM events WHERE seq = ?").get(seq) as
      { seq: number; event: string; digest: string | null } | undefined;
    if (found === undefined) return undefined;
    return { seq: Number(found.seq), event: String(found.event), digest: found.digest, after: this.#digests.get(Number(found.seq) - 1) ?? SEED };
  }

  close(): void {
    this.#db.close();
  }
}
