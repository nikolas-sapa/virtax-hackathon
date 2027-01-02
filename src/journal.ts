// The second book: what each machine says about whom it talked to, kept outside every machine (docs/19).
//
// The gateway's ledger is the first book. It is the one the rewind set is computed from, and it is written by the
// same code that computes it — a fault there would hide from there. So the relay in each machine also tells a
// second service, this one, whom it is talking to, and this file never hears of the ledger. It is a virtax host
// service: it runs beside the machines on the worker, and every machine reaches it at one address
// (sources/virtax-docs-services.md:7). A rewind gives a machine back its disk and its memory; what this service
// keeps on the worker — in its `data` directory, where the worker names one, and beside its config where it does
// not, as on the 0.1.21 we run — is not either of those, and stays (sources/virtax-docs-services.md:55).
// That is the whole point of telling it through the platform: a journal kept in the machine would be rewound
// with the machine, and could never check the rewind that took it back.
//
// Who is calling is not taken from what the machine says. A machine's packets arrive at the service with the
// machine's own address as their source, and the worker answers who that is (`WhoIs`,
// sources/virtax-docs-services.md:71). That is the `machine` of a contact. The `as` of a contact is the name the
// machine gave itself when it joined the group — the same claim the gateway takes at `begin`, no stronger.
//
// The journal is deliberately dumb. It takes one line per contact and answers with the lines it has. It does not
// follow undos, forget machines, or take anything back: a record that can be undone is no second book.
import { createServer, type IncomingMessage, type RequestListener, type ServerResponse } from "node:http";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { hostServiceRuntime } from "virtax";

/** One contact, as the journal keeps it: the machine that called (as the platform says it is), the name it gave
 *  itself, the name it called, the key of that call, when the journal heard of it in its own milliseconds, and,
 *  when the machine said so, when the contact was made — for a busy machine speaks late, and the two are not the
 *  same moment. The derivation reads the contact's time, and the journal's own stamp stays for the order it heard. */
export interface Contact {
  readonly machine: string;
  readonly as: string;
  readonly to: string;
  readonly key: string;
  readonly at: number;
  readonly said?: number;
}

const same = (one: Contact, other: Contact): boolean =>
  one.machine === other.machine && one.as === other.as && one.to === other.to && one.key === other.key;

/** Reads the contacts that the journal keeps, in the order that it heard them. */
export function readContacts(file: string): Contact[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter((line) => line.trim() !== "").map((line) => JSON.parse(line) as Contact);
}

const LARGEST = 2 ** 20;

/** What a relay tells us, and what we answer. `whoIs` is the platform's word on who calls; a caller that it does
 *  not know is no machine, and is refused. A contact that is already there is answered as taken, and kept once:
 *  the relay asks again when an answer of ours is lost, and one call is one contact. */
export function journalDoor(whoIs: (address: string) => Promise<string | undefined>, file: string,
  { read, reply }: {
    read: (request: IncomingMessage, largest?: number) => Promise<Buffer>;
    reply: (response: ServerResponse, status: number, body: unknown) => void;
  }): RequestListener {

  const keep = (contact: Contact): void => {
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${JSON.stringify(contact)}\n`, { flag: "a" });
  };

  return async (request, response) => {
    if (request.method === "GET" && request.url === "/contacts") return reply(response, 200, readContacts(file));
    if (request.method !== "POST" || request.url !== "/contacts") return reply(response, 404, { error: "not-found" });
    const said = JSON.parse((await read(request, LARGEST)).toString("utf8") || "null") as Partial<Contact> | null;
    if (typeof said?.as !== "string" || said.as === "" || typeof said.to !== "string" || said.to === "" || typeof said.key !== "string" || said.key === "")
      return reply(response, 400, { error: "not-what-a-relay-says" });
    // A machine's connection arrives as an IPv4 address written the IPv6 way, as it does at the gateway (src/gateway.ts):
    // the worker knows the machine by the address alone.
    const machine = await whoIs((request.socket.remoteAddress ?? "").replace(/^::ffff:/, ""));
    if (machine === undefined) {
      // Not silence in the journal's own log: a book that refuses machines without a word would be empty, and nobody
      // would know why. It goes to the service's log on the worker, which is read with sudo.
      console.error(`the journal refused a call from ${request.socket.remoteAddress}: the platform does not know that address as a machine`);
      return reply(response, 403, { error: "not-a-machine", message: "only a machine of this worker journals here" });
    }
    const when = typeof said.said === "number" && said.said > 0 && said.said <= Date.now() + 1000 ? said.said : undefined;
    const contact: Contact = { machine, as: said.as, to: said.to, key: said.key, at: Date.now(), ...(when === undefined ? {} : { said: when }) };
    if (!readContacts(file).some((kept) => same(kept, contact))) {
      keep(contact);
      console.error(`the journal heard of a contact: ${JSON.stringify(contact)}`);
    }
    reply(response, 202, {});
  };
}

/** From the journal alone: when each machine could first have heard of what `seed` knew at `since`, by the names
 *  that it saw talk. A contact carries what its caller knew when it was made, and what the other answered with
 *  when it answered, so it is read both ways, at the time the contact was made — what the machine said of it, or,
 *  where it said nothing, when the journal heard. A contact from before `since` is not read at all: the journal
 *  keeps every run's contacts, and what was said before `seed` knew this has no part in it. What the journal has
 *  no word of — a call whose telling of it never arrived — it cannot speak of: this is the second book's answer,
 *  no more, and docs/19 says what that is worth. */
export function heardSince(contacts: readonly Contact[], seed: string, since: number): Map<string, number> {
  const when = new Map<string, number>([[seed, since]]);
  for (let changed = true; changed; ) {
    changed = false;
    for (const { as, to, at, said } of contacts) {
      const whenMade = said ?? at;
      if (whenMade < since) continue;
      for (const [from, other] of [[as, to], [to, as]] as const) {
        const known = when.get(from);
        if (known === undefined) continue;
        const reaches = Math.max(known, whenMade);
        const had = when.get(other);
        if (had === undefined || reaches < had) {
          when.set(other, reaches);
          changed = true;
        }
      }
    }
  }
  return when;
}

if (import.meta.main) {
  const runtime = await hostServiceRuntime();
  // Where the worker gives this service room to keep things: VIRTAX_DATA, and, on a release that names it nothing,
  // beside the config that the worker hands out. Either way it is the worker's, and no machine's.
  const home = process.env.VIRTAX_DATA ?? dirname(process.argv.find((argument) => argument.startsWith("--config="))!.slice("--config=".length));
  const file = join(home, "contacts.jsonl");
  process.umask(0o077);
  const door = journalDoor(async (address) => (await runtime.whoIs(address))?.id, file, {
    read: async (request, largest = LARGEST) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body = Buffer.concat(chunks);
      if (body.length > largest) throw new RangeError("too large");
      return body;
    },
    reply: (response, status, body) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(body));
    },
  });
  const server = createServer(door);
  await new Promise<void>((done, failed) => server.once("error", failed).listen(80, runtime.listen, done));
  console.log(`the journal listens on ${runtime.listen}, at ${file}`);
}
