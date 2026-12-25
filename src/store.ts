// Keeps the ledger: one row per event, on disk before anyone is told of it.
import { DatabaseSync } from "node:sqlite";
import { type Command, type Event, type Ledger, decide, empty, evolve } from "./ledger.ts";

export class Store {
  readonly ledger: Ledger = empty();
  readonly #db: DatabaseSync;
  readonly #append;
  readonly #changed: () => void;

  /** `changed`: told after each event, so that whoever waits for one looks again. */
  constructor(file: string, changed = (): void => {}) {
    this.#changed = changed;
    this.#db = new DatabaseSync(file);
    // FULL: a commit returns once the disk has it. EXCLUSIVE: a second gateway on this file fails at once.
    this.#db.exec("PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL");
    this.#db.exec("CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, event TEXT NOT NULL) STRICT");
    for (const row of this.#db.prepare("SELECT event FROM events ORDER BY seq").iterate()) evolve(this.ledger, JSON.parse(String(row["event"])) as Event);
    this.#append = this.#db.prepare("INSERT INTO events (seq, event) VALUES (?, ?)");
  }

  /** Decides, writes, then applies. Synchronous, so no two commands ever interleave. */
  run(command: Command): Event | undefined {
    const event = decide(this.ledger, command);
    if (event) {
      this.#append.run(this.ledger.count + 1, JSON.stringify(event));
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
      events.forEach((event, at) => this.#append.run(this.ledger.count + 1 + at, JSON.stringify(event)));
      this.#db.exec("COMMIT");
    } catch (error) {
      // SQLite may have done so itself, as when the disk is full.
      if (this.#db.isTransaction) this.#db.exec("ROLLBACK");
      throw error;
    }
    for (const event of events) evolve(this.ledger, event);
    this.#changed();
    return events;
  }

  close(): void {
    this.#db.close();
  }
}
