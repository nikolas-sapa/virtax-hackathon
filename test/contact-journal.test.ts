// The second book: what the machines tell the journal, and what it says on its own (docs/19, src/journal.ts).
//
// Two machines of a group talk through the real gateway, and their relays — which the controller starts in the
// machines on a server — tell a journal that stands outside them, as the journal host service stands on the worker.
// In the end two books say who talked to whom: the gateway's ledger, which the rewind set is computed from, and the
// journal, which no rewind touches. They must say the same. Who called is not taken from what the relay says: here,
// as on a server, the platform says who calls — each machine reaches the journal at a door of its own, and the door
// answers who that is, as the worker's WhoIs does.
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { type IncomingMessage, type ServerResponse, createServer, request as plain } from "node:http";
import { request } from "node:https";
import { type AddressInfo, createServer as listener } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { HUB } from "../src/group.ts";
import { heardSince, journalDoor, readContacts, type Contact } from "../src/journal.ts";
import { operator } from "../src/operator.ts";

const FRONT = "front.internal", WAREHOUSE = "warehouse.internal";

let python: string | undefined;
try {
  execFileSync("python3", ["--version"]);
  python = "python3";
} catch { /* not here */ }
const skip = python === undefined ? "no python3 here" : false;

const soon = (ms = 20): Promise<void> => new Promise((done) => setTimeout(done, ms));
async function until<Value>(what: string, look: () => Promise<Value | undefined | false> | Value | undefined | false): Promise<Value> {
  for (const over = Date.now() + 20_000; Date.now() < over; await soon()) {
    const seen = await look();
    if (seen) return seen;
  }
  throw new Error(`it never happened: ${what}`);
}

const read = async (request: IncomingMessage, largest = 2 ** 20): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
    if (chunks.reduce((sum, one) => sum + one.length, 0) > largest) throw new RangeError("too large");
  }
  return Buffer.concat(chunks);
};
const reply = (response: ServerResponse, status: number, body: unknown): void => {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
};

/** The journal behind one door, that says one thing of who calls it — or nothing, and then nobody may journal there. */
async function journalOf(who: string | undefined, file: string): Promise<{ port: number; close: () => Promise<void> }> {
  const server = createServer(journalDoor(async () => who, file, { read, reply }));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    port: (server.address() as AddressInfo).port,
    close: () => new Promise((done) => (server.closeAllConnections(), server.close(() => done()))),
  };
}

/** One request to a journal's door, and the status that it answered with. The journal is plain HTTP, as a machine
 *  reaches a host service (sources/virtax-docs-services.md:289). */
const ask = async (port: number, method: string, path: string, body?: unknown): Promise<{ status: number; body: string }> =>
  new Promise((done, failed) => {
    const asked = plain({ host: "127.0.0.1", port, method, path }, (response) => {
      let text = "";
      response.on("data", (chunk: Buffer) => (text += String(chunk)));
      response.on("end", () => done({ status: response.statusCode!, body: text }));
    }).once("error", failed);
    asked.end(body === undefined ? undefined : JSON.stringify(body));
  });

test("the journal keeps what a machine tells it, under the name that the platform gives it, and no more than once", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "undo-journal-"));
  t.after(() => rmSync(home, { recursive: true }));
  const file = join(home, "contacts.jsonl");
  const { port, close } = await journalOf("a", file);
  t.after(close);

  const told = { as: FRONT, to: WAREHOUSE, key: "k1" };
  assert.equal((await ask(port, "POST", "/contacts", told)).status, 202);
  assert.equal((await ask(port, "POST", "/contacts", told)).status, 202, "asked again, for an answer of ours that was lost");
  assert.equal((await ask(port, "POST", "/contacts", { ...told, key: "k2" })).status, 202);
  assert.equal((await ask(port, "POST", "/contacts", { to: WAREHOUSE, key: "k3" })).status, 400, "no name to say");
  assert.equal((await ask(port, "POST", "/contacts", { as: FRONT, key: "k4" })).status, 400, "no one to say it to");
  assert.equal((await ask(port, "POST", "/contacts", "not a contact")).status, 400);
  assert.equal((await ask(port, "GET", "/contacts")).status, 200);
  assert.deepEqual(readContacts(file).map(({ as, to, key, machine }) => ({ as, to, key, machine })), [
    { as: FRONT, to: WAREHOUSE, key: "k1", machine: "a" }, { as: FRONT, to: WAREHOUSE, key: "k2", machine: "a" },
  ], "one call is one contact, and the platform said who called");
  const at = readContacts(file).map(({ at }) => at);
  assert.ok(at[0]! <= at[1]!, "in the order that they came");
});

test("a caller that the platform does not know is no machine, and is refused", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "undo-journal-"));
  t.after(() => rmSync(home, { recursive: true }));
  const { port, close } = await journalOf(undefined, join(home, "contacts.jsonl"));
  t.after(close);
  const answer = await ask(port, "POST", "/contacts", { as: FRONT, to: WAREHOUSE, key: "k1" });
  assert.equal(answer.status, 403);
  assert.equal(readContacts(join(home, "contacts.jsonl")).length, 0, "and nothing of it is kept");
});

test("a door that is not the journal's says so", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "undo-journal-"));
  t.after(() => rmSync(home, { recursive: true }));
  const { port, close } = await journalOf("a", join(home, "contacts.jsonl"));
  t.after(close);
  assert.equal((await ask(port, "GET", "/nothing")).status, 404);
  assert.equal((await ask(port, "POST", "/elsewhere", { as: FRONT, to: WAREHOUSE, key: "k1" })).status, 404);
});

test("from the journal alone: who could have heard of what a machine knew, and who not", async (t) => {
  const contact = (as: string, to: string, at: number): Contact => ({ as, to, key: `${as}-${to}-${at}`, machine: as, at });
  // The shop tells the warehouse after it was told the wrong thing, the warehouse tells the bookkeeper after that.
  // The counter talked to the warehouse before any of it, and once more long after, on a matter of its own.
  const contacts = [
    contact("counter", "warehouse", 90),
    contact("shop", "warehouse", 150),
    contact("warehouse", "books", 200),
  ];
  const heard = (since: number, all: Contact[] = contacts): string[] => [...heardSince(all, "shop", since).keys()].sort();
  assert.deepEqual(heard(100), ["books", "shop", "warehouse"], "the shop's knowledge reaches the bookkeeper, through the warehouse");
  assert.deepEqual(heard(160), ["shop"], "a contact that came before the seed knew anything is not read");
  assert.deepEqual([...heardSince(contacts, "counter", 100).keys()].sort(), ["counter"],
    "the counter's talk with the warehouse was before the shop knew anything: from the journal alone, it heard nothing of it");
  assert.deepEqual([...heardSince(contacts, "warehouse", 150).keys()].sort(), ["books", "shop", "warehouse"],
    "and a contact is read both ways: what the warehouse answered, the shop could hear");
  assert.deepEqual(heard(100, [...contacts, contact("counter", "warehouse", 900)]), ["books", "counter", "shop", "warehouse"],
    "but had the counter gone back to the warehouse after, the journal would have it among them");
  // A busy machine speaks late: the journal heard of the counter's early word after the orders began. The contact
  // was made before, and that is the time the derivation reads — the machine said when it was.
  const late = { ...contact("counter", "warehouse", 90), at: 900, said: 90 };
  assert.deepEqual([...heardSince([contact("shop", "warehouse", 150), late], "shop", 100).keys()].sort(), ["shop", "warehouse"],
    "a report that arrived late is read at the time of the contact, not of the report");
  assert.deepEqual([...heardSince([{ ...contact("counter", "warehouse", 900), at: 900 }, contact("shop", "warehouse", 150)], "shop", 100).keys()].sort(),
    ["counter", "shop", "warehouse"],
    "and one whose time was not said is read at the time the journal heard of it");
  assert.deepEqual([...heardSince([], "shop", 0).keys()], ["shop"], "and a journal with nothing in it says nothing");
});

test("the two books agree: what the journal was told is what the ledger wrote, and the platform's word for who called is the machine that the ledger knows", { skip }, async (t) => {
  const { call, operate, contacts, close } = await setUp(t);
  t.after(close);
  await call(FRONT, WAREHOUSE, { body: "one" });
  await call(FRONT, WAREHOUSE, { body: "two" });
  await call(WAREHOUSE, FRONT, { method: "GET", path: "/back" });

  const told = await until("the journal has all three contacts", async () => {
    const kept = readContacts(contacts);
    return kept.length === 3 ? kept : undefined;
  });
  const ledger = await operate.ledger();
  // In the ledger a message's `to` is the segment of the machine that it was for; its name is what the journal is told.
  const nameOf = new Map(ledger.segments.filter(({ name }) => name !== undefined).map(({ machine, name }) => [machine, name!]));
  const of = new Map(ledger.segments.map((segment) => [segment.id, segment]));
  const book = new Set(ledger.messages.map(({ segment, to }) => `${nameOf.get(of.get(segment)!.machine)}>${nameOf.get(of.get(to)!.machine)}`));
  assert.deepEqual([...new Set(told.map(({ as, to }) => `${as}>${to}`))].sort(), [...book].sort(),
    "the journal and the ledger saw the same conversations");
  const machineOf: Record<string, string> = { [FRONT]: "a", [WAREHOUSE]: "b" };
  assert.ok(told.every(({ as, machine }) => machine === machineOf[as]), "and the platform's word for who called is the machine that the ledger knows");
});

/** Two machines that talk, their relays, the real gateway, and the journal that stands outside them. */
async function setUp(t: TestContext): Promise<{
  call: (from: typeof FRONT | typeof WAREHOUSE, to: string, options?: { method?: string; path?: string; body?: string }) => Promise<number>;
  operate: ReturnType<typeof operator>;
  contacts: string;
  close: () => Promise<void>;
}> {
  const home = mkdtempSync(join(tmpdir(), "undo-journal-"));
  execFileSync(join(import.meta.dirname, "../infra/certificates.sh"), [home, FRONT, WAREHOUSE, HUB]);
  const names = [FRONT, WAREHOUSE] as const;
  const ends: (() => void)[] = [];
  const contacts = join(home, "contacts.jsonl");

  // One door of the journal for each machine, as the one address of the real journal is reached by each machine from
  // its own: the door says who calls, as the worker's WhoIs does.
  const journals = await Promise.all([journalOf("a", contacts), journalOf("b", contacts)]);
  const journalPort = { [FRONT]: journals[0]!.port, [WAREHOUSE]: journals[1]!.port };
  ends.push(...journals.map(({ close }) => close));

  const free = await Promise.all(Array.from({ length: 4 }, () => new Promise<ReturnType<typeof listener>>((done) => { const one = listener().listen(0, "127.0.0.1", () => done(one)); })));
  const doors = { [FRONT]: (free[0]!.address() as AddressInfo).port, [WAREHOUSE]: (free[1]!.address() as AddressInfo).port };
  const relays = { [FRONT]: (free[2]!.address() as AddressInfo).port, [WAREHOUSE]: (free[3]!.address() as AddressInfo).port };
  for (const one of free) await new Promise<void>((done) => one.close(() => done()));

  const programs: Record<string, number> = {};
  for (const name of names) {
    const program = createServer((_, response) => void response.end("ok"));
    await new Promise<void>((done) => program.listen(0, "127.0.0.1", done));
    programs[name] = (program.address() as AddressInfo).port;
    ends.push(() => (program.closeAllConnections(), program.close()));
  }
  writeFileSync(join(home, "group.json"), JSON.stringify({ names: programs, doors }));
  // Which machine is behind each door, as the worker says on a server, is read at each call.
  const sayWho = (): void => writeFileSync(join(home, "who.json"), JSON.stringify({ [FRONT]: "a", [WAREHOUSE]: "b" }));
  sayWho();

  const gateway = spawn(process.execPath, [join(import.meta.dirname, "gateway-process.ts"), home, "{}"], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise<void>((done, failed) => {
    gateway.stdout!.once("data", () => done());
    gateway.once("exit", () => failed(new Error("the gateway ended before it listened")));
  });
  ends.push(() => gateway.kill("SIGKILL"));

  const running: Record<string, ChildProcess> = {};
  const said: Record<string, string> = {};
  await Promise.all(names.map(async (name) => {
    const relay = spawn(python!, [
      join(import.meta.dirname, "../guest/relay.py"), `127.0.0.1:${doors[name]}`, join(home, "site.pem"), join(home, "site.key"), join(home, "ca.pem"),
      `127.0.0.1:${relays[name]}`, `--group=${names.join(",")}`, `--as=${name}`, `--journal=127.0.0.1:${journalPort[name]}`,
    ], { env: { ...process.env, UNDO_INBOX: join(home, name + ".sqlite") }, stdio: ["ignore", "ignore", "pipe"] });
    said[name] = "";
    relay.stderr!.on("data", (chunk: Buffer) => (said[name] += String(chunk)));
    running[name] = relay;
    ends.push(() => relay.kill("SIGKILL"));
    await until("the relay listens", () => said[name]!.includes("listens on"));
  }));

  const operate = operator(join(home, "operator.sock"));
  await operate.run({ do: "begin", machine: "a", name: FRONT });
  await operate.run({ do: "begin", machine: "b", name: WAREHOUSE });

  const ca = readFileSync(join(home, "ca.pem"));
  /** A program in `from` calls `to`, as it would call any website. */
  const call = (from: typeof FRONT | typeof WAREHOUSE, to: string, options: { method?: string; path?: string; body?: string } = {}): Promise<number> =>
    new Promise((done, failed) => {
      const { method = "POST", path = "/", body } = options;
      request({ host: "127.0.0.1", port: relays[from], servername: to, ca, method, path, agent: false, headers: { host: to } }, (response) => {
        response.resume();
        response.once("end", () => done(response.statusCode!));
      }).once("error", failed).end(body);
    });
  t.after(() => {
    for (const end of ends) end();
    rmSync(home, { recursive: true });
  });
  return { call, operate, contacts, close: async (): Promise<void> => {} };
}
