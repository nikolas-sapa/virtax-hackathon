// Moves machines and the ledger together: start, checkpoint, undo, fork.
//
// virtax and the ledger cannot change in one step, so the ledger always goes first and every step can be done
// again: a controller killed anywhere is run again with the same words and finishes the work.
import { setTimeout as sleep } from "node:timers/promises";
import { type Client, type Device, type Machine, MiB, type OciImage, type OciPoint, type PointId, VirtaxError } from "virtax";
import type { Guest } from "./gateway.ts";
import type { Effect, Segment } from "./ledger.ts";
import type { Operator } from "./operator.ts";

const TICKET = "undo-ticket";
const OWNER = "undo-owner";
const LABEL = "undo-for-agents";
/** On a machine made from a checkpoint: which one, and for which undone machine. How a rerun finds it. */
const FROM = "undo-from";
export const INSTEAD_OF = "undo-instead-of";
/** On a network: when we made it, in milliseconds. virtax does not say. */
const MADE = "undo-made";

/** Inside a machine: our authority's certificate, guest/cut.c, and, when a route names a guess, the relay. */
const CA = "/etc/undo/ca.pem";
const CUT = "/etc/undo/cut";
const RELAY = "/etc/undo/relay.py";
/** Where images keep the authorities that programs trust. */
const BUNDLES = ["/etc/ssl/certs/ca-certificates.crt", "/etc/ssl/cert.pem", "/etc/pki/tls/certs/ca-bundle.crt", "/etc/ssl/ca-bundle.pem"];
/** For programs that bring a list of their own. Each of these is the program's own, documented setting. */
const TRUST = Object.fromEntries(["SSL_CERT_FILE", "CURL_CA_BUNDLE", "REQUESTS_CA_BUNDLE", "NODE_EXTRA_CA_CERTS", "GIT_SSL_CAINFO", "AWS_CA_BUNDLE"].map((name) => [name, CA]));

/** virtax has no time limit of its own, and says nothing while it waits, as for room in its pool. */
const PATIENCE_MS = 20_000;
/** While a slow disk is busy a save can need longer than that, and is not done sooner for being begun again. A person's
 *  is waited for this many times as long, and the watcher's twice as long at each new try, up to the same. */
const SAVE_PATIENCE = 4;
/** An image may be large, and come from far away: half an hour. */
const IMAGE_PATIENCE = 90;
/** An image did not come. Not a fault of ours. */
export class NoImage extends Error {}
/** Said to be removed, and it is not. Not a fault of ours either. */
export class StillThere extends Error {}
/** Longer than any save is waited for: one that still runs must not lose its gate. */
export const TAKE_OVER_MS = PATIENCE_MS * SAVE_PATIENCE + 10_000;
/** What a save books of the storage pool. When the pool is full, a save never ends, and virtax says nothing: we look first. */
const SAVE_BYTES = 200 * 2 ** 20;
/** virtax keeps half of the pool in reserve, this much at most. */
const RESERVE_BYTES = 64 * 2 ** 30;
/** The watcher leaves the last saves to the person, who needs one for each review. */
const FOR_THE_PERSON = 3;
/** Saves left before the pool is full, at which every save says so loudly: virtax says nothing, and the person must
 *  run `undo clean`, or the next saves wait for ever. */
const NEAR_FULL = 5;
/** A machine is made soon after its network. One that is this old and has none belongs, as good as surely, to something that was cut
 *  short. Were it not so, that start or copy would fail and say so, and could be said again. */
const ABANDONED_MS = 60 * 60_000;
/** Labels the save that is made at the start of a machine and removed at once. */
const FIRST = "first-save";
/** The label of a save that the watcher makes. */
export const GUESS = "guess";

/** For crash tests: `UNDO_CRASH_AT=undo-created` ends the process there. */
const crashPoint = (name: string): void => {
  if (process.env["UNDO_CRASH_AT"] === name) process.kill(process.pid, "SIGKILL");
};

export interface Undone { machine: Machine; left: Effect[]; ms: number }

const addressesOf = (devices: readonly Device[]): string[] => devices.flatMap((device) => (device.kind === "net" && device.ip ? [device.ip] : []));

export class Controller {
  readonly #client: Client;
  readonly #gateway: Operator;
  readonly #takeOver: number;
  readonly #patience: number;
  readonly #glance: number;
  readonly #abandoned: number;
  readonly #at: (step: string) => void | Promise<void>;
  #saving = 0;
  /** `at`: told of each step that a kill could fall on. A test stops it there. */
  constructor(client: Client, gateway: Operator, { takeOver = TAKE_OVER_MS, patience = PATIENCE_MS, glance = 5_000, abandoned = ABANDONED_MS, at = crashPoint as (step: string) => void | Promise<void> } = {}) {
    this.#client = client;
    this.#gateway = gateway;
    this.#takeOver = takeOver;
    this.#patience = patience;
    this.#glance = glance;
    this.#abandoned = abandoned;
    this.#at = at;
  }

  /** The image, fetched if it is not here. When its registry refuses, virtax asks again for ever and says so on the disk only. */
  async #image(reference: string): Promise<OciImage> {
    const { disk: disks, image } = this.#client;
    const disk = await disks.fromImage(reference, { labels: { [LABEL]: "disk" } });
    let why: string | undefined;
    const looking = setInterval(() => {
      void disks.get(disk).then(({ waiting }) => {
        if (waiting === undefined || waiting === why) return;
        why = waiting;
        console.error(`${reference} is not here yet: ${why}`);
      }, () => undefined); // only a look: the wait itself says what is wrong
    }, this.#glance);
    try {
      return await this.#soon(`fetching ${reference}`, (signal) => image.oci(disk, { signal }), this.#patience * IMAGE_PATIENCE);
    } catch (error) {
      await this.#soon("removing its disk", () => disks.remove(disk)).catch((left: unknown) => console.error(`the disk ${disk.id} may still be there: ${(left as Error).message}`));
      if (error instanceof VirtaxError) throw error;
      throw new NoImage(`${(error as Error).message}${why === undefined ? "" : `. The last that it said: ${why}`}`, { cause: error });
    } finally {
      clearInterval(looking);
    }
  }

  /** An agent's machine: on a network of its own, with nothing let out. Only host services can be reached.
   *  `as`: what the other machines of its group call it, such as warehouse.internal. */
  async start(options: { name: string; image: string; as?: string; cpus?: number; memory?: number; args?: string[] }): Promise<Machine> {
    const { machine } = this.#client;
    const { guest } = await this.#gateway.guest();
    if (options.as !== undefined && !guest.group?.includes(options.as)) throw new Error(`the gateway was not set up with a machine called ${options.as}`);
    const from = await this.#image(options.image);
    const made = await machine.create({
      name: options.name,
      labels: { [LABEL]: "machine" },
      from,
      devices: [await this.#net(options.name, "eth0")],
      ...(options.cpus ? { cpus: options.cpus } : {}),
      ...(options.memory ? { memory: options.memory } : {}),
      ...(options.args ? { args: options.args } : {}),
      ...(guest.sites.length || options.as !== undefined ? { env: TRUST } : {}),
    });
    if (options.as === undefined) {
      await this.#gateway.run({ do: "begin", machine: made.id });
      const running = await machine.until(made, "running");
      await this.#prepare(made.id, guest);
      await this.#storeOnce(made.id);
      return running;
    }
    // A name belongs to one machine until a person says that it was removed, so it is taken last, when nothing can go wrong with that machine any more.
    // Until then the gateway tells whoever asks in it to ask again.
    const begun = async (): Promise<boolean> => (await this.#gateway.ledger()).segments.some((segment) => segment.machine === made.id);
    let naming = false;
    try {
      const running = await machine.until(made, "running");
      await this.#prepare(made.id, guest, options.as);
      await this.#storeOnce(made.id);
      naming = true;
      await this.#gateway.run({ do: "begin", machine: made.id, name: options.as });
      return running;
    } catch (error) {
      // The gateway may have died after it had written the name down. Then the machine stays, for the name is taken.
      const stays = naming && (await begun().catch(() => {
        console.error(`the gateway does not say whether ${made.id} is ${options.as} now. If \`undo ls\` does not show it, remove it`);
        return true;
      }));
      if (!stays) await this.#discard(made.id);
      throw error;
    }
  }

  /** Before the first checkpoint, so that every copy has it too. The websites' names lead to the gateway, and programs
   *  trust it under those names. The machine's own command has started by now: it finds the names a moment later.
   *  When a route names a guess, the names lead to the relay instead, which asks the gateway for the programs. In a group
   *  so do the names of the other machines, and the relay takes what they say to this one. */
  async #prepare(id: Machine["id"], { address, sites, atOnce = [], ca, cut, relay: given, group = [], journal }: Guest, as?: string): Promise<void> {
    const inGroup = as !== undefined;
    const relay = inGroup || !given?.onlyInGroup ? given : undefined;
    const { fs } = this.#client.machine;
    const root = { user: "root" };
    await fs.mkdir(id, "/etc/undo", { mode: 0o755, ...root });
    await fs.write(id, CUT, Buffer.from(cut, "base64"), { mode: 0o755, ...root });
    if (sites.length === 0 && !inGroup) return;
    await fs.write(id, CA, ca, { mode: 0o644, ...root });
    const bundles = new Set<string>();
    for (const path of BUNDLES) if (await fs.exists(id, path, root)) bundles.add(await fs.realpath(id, path, root));
    const add = async (path: string, more: string): Promise<void> => {
      // The machine's own command runs already, and may have put anything here.
      const file = (await fs.exists(id, path, root)) ? await fs.stat(id, path, root) : undefined;
      if (file && (!file.isFile || file.size > MiB(4))) throw new Error(`${path} in ${id} is not a file as an image has it`);
      const had = file ? `${Buffer.from(await fs.read(id, path, { length: file.size, ...root })).toString().trimEnd()}\n` : "";
      await fs.write(id, path, had + more, { mode: 0o644, ...root });
    };
    if (relay === undefined) {
      for (const path of bundles) await add(path, ca);
      await add("/etc/hosts", `${address} ${sites.join(" ")}\n`);
      return;
    }
    // The relay is installed for every image, but it needs python3 to run, with the modules that some images leave out.
    // Without them it would end as it starts, and nobody would see that. An image that has none is not
    // guessed into: its programs are held the ordinary way, and the operator sees so here, at the start.
    if (!(await this.#ran(id, ["python3", "-c", `import http.client, http.server, ssl${inGroup ? ", sqlite3" : ""}`], 30_000))) {
      if (inGroup) throw new Error(`machine ${id} has no python3 with http, ssl and sqlite3, so it cannot run the relay, and no other machine of its group could reach it. Its image needs them`);
      console.error(`machine ${id} has no python3 with http and ssl, so it cannot run the relay: its programs are held the ordinary way, and none of them is given a guess`);
      for (const path of bundles) await add(path, ca);
      await add("/etc/hosts", `${address} ${sites.join(" ")}\n`);
      return;
    }
    // The websites' names stay in the machine, at the relay. It asks the gateway under their names, with the
    // site's own certificate; a program with root could read that key and fool only its own machine's programs.
    await fs.write(id, "/etc/undo/site.pem", relay.cert, { mode: 0o600, ...root });
    await fs.write(id, "/etc/undo/site.key", relay.key, { mode: 0o600, ...root });
    await fs.write(id, RELAY, relay.script, { mode: 0o755, ...root });
    for (const path of bundles) await add(path, ca);
    const names = [...sites.filter((site) => !atOnce.includes(site)), ...(inGroup ? group : [])];
    await add("/etc/hosts", `127.0.0.2 ${names.join(" ")}\n${atOnce.length ? `${address} ${atOnce.join(" ")}\n` : ""}`);
    // The relay is told its own name in the group, so that what it says of itself to the journal is the same claim
    // the gateway took at `begin`, and where the journal is, when there is one (docs/19).
    const told = `${inGroup ? ` --group=${group.join(",")}${as ? ` --as=${as}` : ""}` : ""}${journal ? ` --journal=${journal}` : ""}`;
    if (!(await this.#ran(id, ["sh", "-c", `nohup python3 ${RELAY} ${address}${told} >>/tmp/undo-relay.log 2>&1 &`]))) {
      throw new Error(`machine ${id} did not start the relay`);
    }
  }

  /** The first save of a machine stores all of its memory, and takes several times as long as each one after it, which stores
   *  what has changed. So we make one before any program waits for it, and remove it: the machine keeps what it shares with
   *  it. Nobody can go back to this save, and the ledger does not know it: a start that is killed here leaves it to `clean`.
   *  Without it all works, only slower. */
  async #storeOnce(id: Machine["id"]): Promise<void> {
    const room = this.#room(await this.#pool());
    if (room !== undefined && room < 1 + FOR_THE_PERSON) return;
    this.#saving += 1;
    const taken = this.#client.machine.capture(id, { labels: { [LABEL]: FIRST } });
    try {
      await this.#soon(`saving ${id} for the first time`, async (signal) => this.#client.waitForReady(await taken, { signal }));
    } catch (error) {
      console.error(`the first save for a guess in ${id} will be a slow one: ${(error as Error).message}`);
    }
    await this.#soon("removing a save", async () => {
      const point = await taken.catch(() => undefined);
      if (point) await this.#client.point.remove(point);
    }).catch((error: unknown) => console.error(`a save of ${id} that nobody needs may still be there: ${(error as Error).message}. \`undo clean\` removes it`));
    this.#saving -= 1;
  }

  /** How many more saves virtax's pool has room for, less those under way: they may not be in its figures yet. Nothing may be
   *  waited for between this and `#saving`, or two at once take the same place. */
  #room(pool: { size: number; used: number } | undefined): number | undefined {
    return pool && Math.floor((pool.size - Math.min(pool.size / 2, RESERVE_BYTES) - pool.used) / SAVE_BYTES) - this.#saving;
  }

  /** `tried`: how often the watcher gave this save up before. */
  async checkpoint(machine: string, label?: string, tried = 0): Promise<{ checkpoint: string; ms: number; savesLeft: number | undefined }> {
    const began = performance.now();
    const room = this.#room(await this.#pool());
    if (room !== undefined && room <= NEAR_FULL)
      console.error(`virtax's storage pool has room for about ${room} more saves. \`undo clean\` makes room if there are histories that are over`);
    if (room !== undefined && room < (label === GUESS ? 1 + FOR_THE_PERSON : 1))
      throw new Error(`virtax's storage pool has room for ${Math.max(0, room)} more saves${label === GUESS ? ", and the last ones are for a person. The programs in the machine wait for the true answers now" : ""}. A larger pool makes room, and \`undo clean\` does if there are histories that are over`);
    this.#saving += 1;
    try {
      const checkpoint = await this.#save(machine, label, tried);
      return { checkpoint, ms: performance.now() - began, savesLeft: room === undefined ? undefined : room - 1 };
    } finally {
      this.#saving -= 1;
    }
  }

  async #save(machine: string, label: string | undefined, tried: number): Promise<string> {
    const { event: closed } = await this.#close(machine);
    const since = performance.now();
    if (closed?.is !== "gate-closed") throw new Error("the gateway did not close the gate");
    const { ticket } = closed;
    let point: OciPoint;
    const { machine: machines, point: points } = this.#client;
    const taken = machines.capture(machine as Machine["id"], { labels: { [LABEL]: "point", [TICKET]: ticket, [OWNER]: machine }, ...(label ? { name: label } : {}) });
    try {
      // Ready, not only taken: a point whose machine stops before it is ready is lost, and undo stops the machine.
      point = await this.#soon(`saving ${machine}`, async (signal) => (await this.#client.waitForReady(await taken, { signal })) as OciPoint, this.#patience * (label === GUESS ? Math.min(SAVE_PATIENCE, 2 ** tried) : SAVE_PATIENCE));
    } catch (error) {
      try {
        await this.#gateway.run({ do: "open-gate", machine, ticket });
      } finally {
        // Only the wait was given up. virtax would still make the point, and one more at each new try, in a full pool.
        await this.#soon("removing a save", async () => points.remove(await taken)).catch(() => undefined);
      }
      throw error;
    }
    await this.#at("checkpoint-captured");
    // The gateway may be killed just now, and is soon back. Given up, the gate would stay closed until it is taken over. So we
    // try until shortly before that, and never under one who has taken it over.
    for (const over = since + this.#takeOver * 0.95; ; await sleep(100)) {
      const refused = await this.#gateway.run({ do: "seal", machine, ticket, point: point.id, ...(label ? { label } : {}) }).then(() => undefined, (error: Error) => error);
      const ledger = await this.#gateway.ledger().catch(() => undefined);
      // It may have been written down, and only the answer lost.
      const sealed = ledger?.segments.find((segment) => segment.point === point.id);
      if (sealed) return sealed.id;
      if (ledger && refused?.message.startsWith("the gateway refused")) {
        // The machine was put back meanwhile, or somebody else saves it. Nobody will ever name this point.
        await this.#soon("removing a save", async () => points.remove(point)).catch(() => undefined);
        throw refused;
      }
      if (performance.now() > over) throw refused ?? new Error("the gateway did not seal the checkpoint");
    }
  }

  /** The watcher and a person may save a machine at once: the second waits for the first. A gate that stays closed was
   *  left so by a checkpoint that was cut short, and is taken over. */
  async #close(machine: string): ReturnType<Operator["run"]> {
    for (const over = performance.now() + this.#takeOver; performance.now() < over; await sleep(50)) {
      try {
        return await this.#gateway.run({ do: "close-gate", machine, yield: true });
      } catch (error) {
        if ((error as { code?: string }).code !== "gate-closed") throw error;
      }
    }
    return this.#gateway.run({ do: "close-gate", machine });
  }

  /** Puts `machine` back to `checkpoint`. Run it again if it was cut short: it goes on from where it was. */
  async undo(machine: string, checkpoint: string): Promise<Undone> {
    const began = performance.now();
    const { segments } = await this.#gateway.ledger();
    // One durable step fences the old machine and discards what it still held. The rest follows from it.
    const fenced = !segments.some((segment) => segment.machine === machine && segment.state === "open");
    if (!fenced) await this.#gateway.run({ do: "undo", machine, checkpoint });
    const { left } = await this.#gateway.undone(machine, checkpoint);
    await this.#at("undo-fenced");

    const restored = await this.#from(this.#sealed(segments, checkpoint), { [INSTEAD_OF]: machine });
    const ms = performance.now() - began;
    await this.#at("undo-restored");
    await this.#replaced(machine, restored.id);
    return { machine: restored, left, ms };
  }

  /** Does what an undo that was cut short left undone for the machine it had made. */
  async finish(machine: string, insteadOf: string): Promise<void> {
    // That machine may itself be gone by now, put back in its turn, or have ended: then the old one is all that is left.
    const alive = (await this.#gateway.ledger()).segments.some((segment) => segment.machine === machine && segment.state === "open");
    const there = alive ? (await this.#client.machine.list({ labels: { [LABEL]: "machine" } })).find(({ id }) => id === machine) : undefined;
    const ready = there && !(there.kind === "oci" && there.ended) ? this.#ready(there.id, true) : undefined;
    const [made, gone] = await Promise.allSettled([ready, this.#discard(insteadOf)]);
    if (made.status === "rejected") throw made.reason;
    if (gone.status === "rejected") throw gone.reason;
    await this.#unused(insteadOf);
    await this.#gateway.run({ do: "restored", machine });
  }

  /** The last of an undo. Only when the old machine is gone does the ledger hear that nothing is left to do. */
  async #replaced(old: string, by: string): Promise<void> {
    await this.#discard(old);
    await this.#unused(old);
    await this.#gateway.run({ do: "restored", machine: by });
  }

  /** Removes the networks that an undo of `old` made and died before it had a machine for. A machine has taken the place of
   *  `old` by now, so whoever else still makes one for it is refused. */
  async #unused(old: string): Promise<void> {
    const { machine, network } = this.#client;
    const made = await network.list({ labels: { [LABEL]: "network", [INSTEAD_OF]: old } });
    if (!made.length) return;
    const used = new Set((await machine.list({ labels: { [LABEL]: "machine" } })).flatMap(({ devices }) => devices.flatMap((device) => (device.kind === "net" ? [device.network as string] : []))));
    for (const { id } of made) {
      if (used.has(id)) continue;
      await network.remove(id).catch(async (error: unknown) => {
        // The watcher and a person may finish the same undo at once.
        if ((await network.list({ labels: { [INSTEAD_OF]: old } })).some((each) => each.id === id)) throw error;
      });
    }
  }

  /** Another machine that goes on from `checkpoint`, on a branch of its own. Of all branches, one can be committed. */
  async fork(checkpoint: string): Promise<Machine> {
    return this.#from(this.#sealed((await this.#gateway.ledger()).segments, checkpoint), {});
  }

  /** Whether a copy made to be put back instead of `machine` exists. An undo that was cut short goes on with it. */
  async insteadOf(machine: string): Promise<boolean> {
    return (await this.#client.machine.list({ labels: { [INSTEAD_OF]: machine } })).length > 0;
  }

  /** Takes a machine of a group that was removed out of it. A person says so, for virtax may not show a machine for a moment that is
   *  not gone. Answers with what it had asked for and not saved: that is given up. */
  async forget(id: string): Promise<{ name: string; lost: string[] }> {
    if ((await this.#client.machine.list()).some((each) => each.id === id)) throw new StillThere(`${id} is still there. Remove it first: vx machine remove ${id}`);
    const { machines } = await this.#gateway.group();
    await this.#gateway.run({ do: "forget", machine: id });
    const each = machines.find(({ machine }) => machine === id);
    return { name: each?.name ?? id, lost: each?.unsaved ?? [] };
  }

  /** Removes the machines whose history is over, undone or on a branch that lost, and then the saves of such
   *  histories, or of a machine that was removed. The ledger never lets anyone start from those again. Machines and disks made from a removed point keep
   *  all they share with it. Answers with what was removed; what could not be is said, and the next time gets it. */
  async clean(): Promise<{ machines: string[]; checkpoints: string[] }> {
    const { segments } = await this.#gateway.ledger();
    const alive = new Set(segments.filter((segment) => segment.state === "open").map((segment) => segment.machine));
    const over = [...new Set(segments.map((segment) => segment.machine))].filter((machine) => !alive.has(machine));
    const there = new Set((await this.#client.machine.list({ labels: { [LABEL]: "machine" } })).map((machine): string => machine.id));
    const gone = over.filter((machine) => there.has(machine));
    for (const machine of gone) await this.#discard(machine);

    const points = new Map((await this.#client.point.list({ labels: { [LABEL]: "point" } })).map((point) => [point.id as string, point]));
    // What such a machine had saved can still be sent: that is in the ledger, and needs no save.
    const removed = new Set<string>(), parents = new Map(segments.map(({ id, parent }) => [id, parent]));
    for (const { id, state } of segments) if (state === "gone") for (let at: string | null | undefined = id; at; at = parents.get(at)) removed.add(at);
    const checkpoints: string[] = [];
    for (const { id, state, point } of segments) {
      const save = (state === "void" || removed.has(id)) && point !== undefined ? points.get(point) : undefined;
      if (!save) continue;
      try {
        await this.#soon(`removing the save of ${id}`, () => this.#client.point.remove(save));
        checkpoints.push(id);
      } catch (error) {
        console.error(`the save of ${id} was not removed: ${(error as Error).message}`);
      }
    }
    // List points FIRST, then active tickets, then sealed points. A seal racing with clean
    // either still had its ticket or will appear in the final ledger read. Tickets never recur.
    const { gated } = await this.#gateway.guesses();
    const latest = (await this.#gateway.ledger()).segments;
    const owners = new Set(latest.map(({ machine }) => machine));
    const recorded = new Set(latest.map(({ point }) => point));
    for (const point of points.values()) {
      const owner = point.labels?.[OWNER];
      const ticket = point.labels?.[TICKET];
      if (!ticket || !owner || !owners.has(owner) || recorded.has(point.id) ||
        gated.some((gate) => gate.ticket === ticket && gate.machine === owner)) continue;
      // The ledger has no name for it, so it is said by virtax's own.
      await this.#soon(`removing orphan ${point.id}`, () => this.#client.point.remove(point))
        .then(() => void checkpoints.push(point.id), (error: unknown) => console.error(`${point.id} was not removed: ${(error as Error).message}`));
    }
    // Of a start that was cut short. One that is under way may lose its own, and is only slower then.
    for (const left of await this.#client.point.list({ labels: { [LABEL]: FIRST } })) {
      await this.#soon(`removing ${left.id}`, () => this.#client.point.remove(left)).catch((error: unknown) => console.error(`${left.id} was not removed: ${(error as Error).message}`));
    }
    return { machines: gone, checkpoints };
  }

  /** What a start, an undo or a copy left behind when it was cut short, and the ledger knows nothing of. A network holds nothing, so an
   *  old one that no machine is on is removed. A machine or a disk may hold somebody's work, or belong to a start that is under
   *  way now: those are only named, and a person decides. */
  async leftBehind(): Promise<{ networks: string[]; machines: string[]; disks: string[] }> {
    const { disk, machine, network, point } = this.#client;
    // Disks before the saves and machines that they may become part of, networks before machines, and machines before the ledger: what was made meanwhile is then seen in the later one.
    const unused = await disk.list({ unused: true, labels: { [LABEL]: "disk" } });
    // virtax calls a disk unused when no machine has it. Those of a save are needed all the same.
    const saved = new Set((await point.list()).flatMap(({ disks }): string[] => Object.values(disks)));
    const made = await network.list({ labels: { [LABEL]: "network" } });
    const machines = await machine.list();
    const attached = new Set(machines.flatMap(({ devices }) => devices.flatMap((device) => (device.kind === "block" ? [device.disk as string] : []))));
    const used = new Set(machines.flatMap(({ devices }) => devices.flatMap((device) => (device.kind === "net" ? [device.network as string] : []))));
    const networks: string[] = [];
    for (const { id, labels } of made) {
      const since = Number(labels?.[MADE]);
      if (used.has(id) || !since || Date.now() - since < this.#abandoned) continue;
      await network.remove(id).then(() => void networks.push(id), (error: unknown) => console.error(`${id} was not removed: ${(error as Error).message}`));
    }
    const known = new Set((await this.#gateway.ledger()).segments.map((segment) => segment.machine));
    return {
      networks,
      machines: machines.filter(({ id, labels }) => labels?.[LABEL] === "machine" && !known.has(id)).map(({ id }) => id),
      disks: unused.map(({ id }) => id).filter((id) => !saved.has(id) && !attached.has(id)),
    };
  }

  #sealed(segments: Segment[], checkpoint: string): Segment & { point: string } {
    const segment = segments.find(({ id }) => id === checkpoint);
    if (segment?.state !== "sealed" || !segment.point) throw new Error(`${checkpoint} is not a checkpoint`);
    return { ...segment, point: segment.point };
  }

  async #net(name: string, device: string, labels: Record<string, string> = {}): Promise<Device> {
    // A network of its own: machines on one network reach each other whatever their egress says, so a branch
    // could otherwise send through another. `egress` is always given, false: left out, it lets everything out.
    const network = await this.#client.network.create({ name, labels: { ...labels, [LABEL]: "network", [MADE]: String(Date.now()) } });
    return this.#client.machine.device.net({ name: device, network, egress: false });
  }

  async #from(checkpoint: Segment & { point: string }, labels: Record<string, string>): Promise<Machine> {
    const { disk, image, machine, point: points } = this.#client;
    const all = { [LABEL]: "machine", [FROM]: checkpoint.id, ...labels };
    const point = (await points.get(checkpoint.point as PointId)) as OciPoint;
    const make = async (): Promise<Machine> => {
      const name = `${point.name || "machine"}-again`;
      const devices: Device[] = [];
      for (const device of point.shape.devices) {
        if (device.kind === "net") devices.push(await this.#net(name, device.name, labels));
        else if (device.name !== "boot") {
          // A person added it, with labels of their own, or none. With ours too, `leftBehind` finds a copy that no machine came for.
          const saved = await disk.get(point.disks[device.name]!);
          devices.push(machine.device.block({ ...device, disk: await disk.copy(saved, { labels: { ...saved.labels, [LABEL]: "disk" } }) }));
        }
      }
      await this.#at("undo-networked");
      return machine.create({ name, labels: all, from: await image.point(point), devices });
    };
    // virtax gives an address again once its machine is gone. A copy that got the one the machine had when it was saved
    // could not tell its dead connections from new ones, and a program would wait on one for ever. So such a copy only
    // keeps that address taken until there is another copy, and goes.
    const had = addressesOf(point.shape.devices);
    const alike = (copy: Machine): boolean => addressesOf(copy.devices).some((address) => had.includes(address));
    // An undo that was cut short may have made it already.
    const there = labels[INSTEAD_OF] ? await machine.list({ labels: all }) : [];
    let made = there.find((copy) => !alike(copy)) ?? (await make());
    const holding = there.filter(alike);
    while (alike(made) && holding.length < 3) {
      holding.push(made);
      made = await make();
    }
    for (const { id } of holding) await this.#discard(id);
    await this.#at("undo-created");
    const { segments } = await this.#gateway.ledger();
    if (!segments.some((segment) => segment.machine === made.id)) {
      try {
        // The bind carries the claim: whoever binds a second copy instead of the same machine is told there is
        // one already, even when both looked and saw none before either had made its copy.
        await this.#gateway.run({ do: "bind", checkpoint: checkpoint.id, machine: made.id, ...(labels[INSTEAD_OF] ? { insteadOf: labels[INSTEAD_OF] } : {}) });
      } catch (error) {
        // Refused, as after a commit: it must not stay. Unless it was bound and only the answer was lost.
        if (!(await this.#gateway.ledger()).segments.some((segment) => segment.machine === made.id)) {
          await this.#discard(made.id);
          throw error;
        }
      }
    }
    return this.#ready(made.id, labels[INSTEAD_OF] !== undefined);
  }

  /** Until it runs, and is rid of its dead connections. Only an undo gives up waiting: the watcher finishes it. Nobody
   *  would finish a copy that a person asked for. */
  async #ready(id: Machine["id"], undo: boolean): Promise<Machine> {
    const { machine } = this.#client;
    const running = await (undo ? this.#soon(`starting ${id}`, (signal) => machine.until(id, "running", { signal })) : machine.until(id, "running"));
    await this.#cut(running);
    return running;
  }

  /** Nothing when virtax does not say: then nobody is kept from trying. */
  async #pool(): Promise<{ size: number; used: number } | undefined> {
    const totals = await Promise.race([this.#client.cluster.totals().catch(() => undefined), sleep(1_000, undefined, { ref: false })]);
    return totals?.pool ? { size: Number(totals.pool), used: Number(totals.poolUsed) } : undefined;
  }

  /** Waits for virtax, but not for ever: then it says for what, and how full the pool is, the usual reason. */
  async #soon<Done>(what: string, wait: (signal: AbortSignal) => Promise<Done>, patience = this.#patience): Promise<Done> {
    const signal = AbortSignal.timeout(patience);
    const late = new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason as Error), { once: true }));
    try {
      return await Promise.race([wait(signal), late]);
    } catch (error) {
      if (!signal.aborted) throw error;
      const pool = await this.#pool();
      const full = pool ? `. Its storage pool is ${Math.round((pool.used / pool.size) * 100)}% full` : "";
      throw new Error(`virtax was not done with ${what} after ${patience / 1000} s${full}`, { cause: error });
    }
  }

  /** A program that waited for an answer when the point was taken would wait for ever: the copy has another address,
   *  and nothing arrives on the old one. We close such connections, and it sees an ordinary network error. */
  async #cut({ id, devices }: Machine): Promise<void> {
    // It runs before it has its new address, and until then no connection looks old: the program waits for this one.
    const addresses = addressesOf(devices);
    // The machine is the agent's, who may have put anything in its place: we give it a few seconds, keep nothing it
    // writes and show none of it. It must not stop an undo, but we say so when it has not worked.
    if (!(await this.#ran(id, [CUT, ...addresses]))) console.error(`Connections from before the checkpoint may still be open in ${id}: the program that closes them did not succeed`);
  }

  /** Runs `command` in the machine as root, and says whether it succeeded, in a few seconds at most. What reads much from a new disk needs longer. */
  async #ran(id: Machine["id"], command: readonly string[], patience = 5_000): Promise<boolean> {
    const signal = AbortSignal.timeout(patience);
    const drop = async (stream: AsyncIterable<unknown>): Promise<void> => {
      for await (const _ of stream);
    };
    const done = async (): Promise<boolean> => {
      const run = await this.#client.machine.spawn(id, [...command], { signal, timeout: patience / 1_000 });
      await run.end();
      const [exit] = await Promise.all([run.exit, drop(run.output), drop(run.errors)]);
      return "code" in exit && exit.code === 0;
    };
    const late = new Promise<false>((say) => signal.addEventListener("abort", () => say(false), { once: true }));
    return Promise.race([done().catch(() => false), late]);
  }

  async #discard(id: string): Promise<void> {
    const { machine, network } = this.#client;
    const [found] = (await machine.list({ labels: { [LABEL]: "machine" } })).filter((each) => each.id === id);
    if (!found) return;
    try {
      if (found.phase !== "stopped") await this.#soon(`stopping ${id}`, (signal) => machine.stop(found, { force: true, wait: true, signal }));
      await machine.remove(found, { disks: "all" });
      for (const device of found.devices) if (device.kind === "net") await network.remove(device.network);
    } catch (error) {
      // The watcher and a person may finish the same undo at once: what matters is that it is gone.
      if ((await machine.list({ labels: { [LABEL]: "machine" } })).some((each) => each.id === id)) throw error;
    }
  }
}
