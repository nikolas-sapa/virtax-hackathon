// Moves machines and the ledger together: start, checkpoint, undo, fork.
//
// virtax and the ledger cannot change in one step, so the ledger always goes first and every step can be done
// again: a controller killed anywhere is run again with the same words and finishes the work.
import { type Client, type Device, type Machine, MiB, type OciPoint, type PointId } from "virtax";
import type { Guest } from "./gateway.ts";
import type { Effect, Segment } from "./ledger.ts";
import type { Operator } from "./operator.ts";

const LABEL = "undo-for-agents";
/** On a machine made from a checkpoint: which one, and for which undone machine. How a rerun finds it. */
const FROM = "undo-from";
const INSTEAD_OF = "undo-instead-of";

/** Inside a machine: our authority's certificate, and guest/cut.c. */
const CA = "/etc/undo/ca.pem";
const CUT = "/etc/undo/cut";
/** Where images keep the authorities that programs trust. */
const BUNDLES = ["/etc/ssl/certs/ca-certificates.crt", "/etc/ssl/cert.pem", "/etc/pki/tls/certs/ca-bundle.crt", "/etc/ssl/ca-bundle.pem"];
/** For programs that bring a list of their own. Each of these is the program's own, documented setting. */
const TRUST = Object.fromEntries(["SSL_CERT_FILE", "CURL_CA_BUNDLE", "REQUESTS_CA_BUNDLE", "NODE_EXTRA_CA_CERTS", "GIT_SSL_CAINFO", "AWS_CA_BUNDLE"].map((name) => [name, CA]));

/** For crash tests: `UNDO_CRASH_AT=undo-created` ends the process there. */
const crashPoint = (name: string): void => {
  if (process.env["UNDO_CRASH_AT"] === name) process.kill(process.pid, "SIGKILL");
};

export interface Undone { machine: Machine; left: Effect[]; ms: number }

export class Controller {
  readonly #client: Client;
  readonly #gateway: Operator;
  constructor(client: Client, gateway: Operator) {
    this.#client = client;
    this.#gateway = gateway;
  }

  /** An agent's machine: on a network of its own, with nothing let out. Only host services can be reached. */
  async start(options: { name: string; image: string; cpus?: number; memory?: number; args?: string[] }): Promise<Machine> {
    const { image, machine } = this.#client;
    const { guest } = await this.#gateway.guest();
    const made = await machine.create({
      name: options.name,
      labels: { [LABEL]: "machine" },
      from: await image.oci(options.image),
      devices: [await this.#net(options.name, "eth0")],
      ...(options.cpus ? { cpus: options.cpus } : {}),
      ...(options.memory ? { memory: options.memory } : {}),
      ...(options.args ? { args: options.args } : {}),
      ...(guest.sites.length ? { env: TRUST } : {}),
    });
    await this.#gateway.run({ do: "begin", machine: made.id });
    const running = await machine.until(made, "running");
    await this.#prepare(made.id, guest);
    return running;
  }

  /** Before the first checkpoint, so that every copy has it too. The websites' names lead to the gateway, and programs
   *  trust it under those names. The machine's own command has started by now: it finds the names a moment later. */
  async #prepare(id: Machine["id"], { address, sites, ca, cut }: Guest): Promise<void> {
    const { fs } = this.#client.machine;
    const root = { user: "root" };
    await fs.mkdir(id, "/etc/undo", { mode: 0o755, ...root });
    await fs.write(id, CUT, Buffer.from(cut, "base64"), { mode: 0o755, ...root });
    if (sites.length === 0) return;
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
    for (const path of bundles) await add(path, ca);
    await add("/etc/hosts", `${address} ${sites.join(" ")}\n`);
  }

  async checkpoint(machine: string, label?: string): Promise<{ checkpoint: string; ms: number }> {
    const began = performance.now();
    const { event: closed } = await this.#gateway.run({ do: "close-gate", machine });
    if (closed?.is !== "gate-closed") throw new Error("the gateway did not close the gate");
    const { ticket } = closed;
    let point: OciPoint;
    try {
      // Ready, not only taken: a point whose machine stops before it is ready is lost, and undo stops the machine.
      point = (await this.#client.machine.capture(machine as Machine["id"], { labels: { [LABEL]: "point" }, ...(label ? { name: label } : {}) }, { wait: true })) as OciPoint;
    } catch (error) {
      await this.#gateway.run({ do: "open-gate", machine, ticket });
      throw error;
    }
    crashPoint("checkpoint-captured");
    const { event } = await this.#gateway.run({ do: "seal", machine, ticket, point: point.id, ...(label ? { label } : {}) });
    if (event?.is !== "sealed") throw new Error("the gateway did not seal the checkpoint");
    const { segments } = await this.#gateway.ledger();
    return { checkpoint: segments.find((segment) => segment.point === point.id)!.id, ms: performance.now() - began };
  }

  /** Checkpoints the machine and hibernates it: the agent costs nothing while a person decides. The gateway's held
   *  effects are untouched by the sleep, and a person may commit while it sleeps; the commit wakes it. Asleep it
   *  holds no processors and no worker's memory: what it still costs is its disks and its saved memory in the pool.
   *  Its connections die in the sleep, as a copy's do. */
  async hold(machine: string, label?: string): Promise<{ checkpoint: string; checkpoint_ms: number; sleep_ms: number }> {
    const { checkpoint, ms } = await this.checkpoint(machine, label);
    const began = performance.now();
    await this.#client.machine.hibernate(machine as Machine["id"], { wait: true });
    return { checkpoint, checkpoint_ms: ms, sleep_ms: performance.now() - began };
  }

  /** Wakes the machine that a person decided about while it slept: it carries on where it slept, the same process.
   *  Its connections died in the sleep, as a copy's do, and the same program that lets a copy's go closes them.
   *  Answers how long it took, or nothing when there is nothing to wake: no machine, none asleep, or one whose
   *  history a commit of another branch gave up. */
  async wake(checkpoint: string): Promise<number | undefined> {
    const { segments } = await this.#gateway.ledger();
    const id = segments.find(({ id }) => id === checkpoint)?.machine;
    if (id === undefined || !segments.some((segment) => segment.machine === id && segment.state === "open")) return undefined;
    const found = (await this.#client.machine.list({ labels: { [LABEL]: "machine" } })).find((machine) => machine.id === id);
    if (found?.phase !== "hibernated") return undefined;
    const began = performance.now();
    await this.#client.machine.wake(found, { wait: true });
    await this.#cut(found.id);
    return performance.now() - began;
  }

  /** Puts `machine` back to `checkpoint`. Run it again if it was cut short: it goes on from where it was. */
  async undo(machine: string, checkpoint: string): Promise<Undone> {
    const began = performance.now();
    const { segments } = await this.#gateway.ledger();
    // One durable step fences the old machine and discards what it still held. The rest follows from it.
    const fenced = !segments.some((segment) => segment.machine === machine && segment.state === "open");
    if (!fenced) await this.#gateway.run({ do: "undo", machine, checkpoint });
    const { left } = await this.#gateway.undone(machine, checkpoint);
    crashPoint("undo-fenced");

    const restored = await this.#from(this.#sealed(segments, checkpoint), { [INSTEAD_OF]: machine });
    const ms = performance.now() - began;
    crashPoint("undo-restored");
    await this.#discard(machine);
    return { machine: restored, left, ms };
  }

  /** Another machine that goes on from `checkpoint`, on a branch of its own. Of all branches, one can be committed. */
  async fork(checkpoint: string): Promise<Machine> {
    return this.#from(this.#sealed((await this.#gateway.ledger()).segments, checkpoint), {});
  }

  /** Removes the machines whose history is over: undone, or on a branch that lost. */
  async clean(): Promise<string[]> {
    const { segments } = await this.#gateway.ledger();
    const alive = new Set(segments.filter((segment) => segment.state === "open").map((segment) => segment.machine));
    const over = [...new Set(segments.map((segment) => segment.machine))].filter((machine) => !alive.has(machine));
    const there = new Set((await this.#client.machine.list({ labels: { [LABEL]: "machine" } })).map((machine): string => machine.id));
    const gone = over.filter((machine) => there.has(machine));
    for (const machine of gone) await this.#discard(machine);
    return gone;
  }

  #sealed(segments: Segment[], checkpoint: string): Segment & { point: string } {
    const segment = segments.find(({ id }) => id === checkpoint);
    if (segment?.state !== "sealed" || !segment.point) throw new Error(`${checkpoint} is not a checkpoint`);
    return { ...segment, point: segment.point };
  }

  async #net(name: string, device: string): Promise<Device> {
    // A network of its own: machines on one network reach each other whatever their egress says, so a branch
    // could otherwise send through another. `egress` is always given, false: left out, it lets everything out.
    const network = await this.#client.network.create({ name, labels: { [LABEL]: "network" } });
    return this.#client.machine.device.net({ name: device, network, egress: false });
  }

  async #from(checkpoint: Segment & { point: string }, labels: Record<string, string>): Promise<Machine> {
    const { disk, image, machine, point: points } = this.#client;
    const all = { [LABEL]: "machine", [FROM]: checkpoint.id, ...labels };
    // An undo that was cut short may have made it already.
    let made: Machine | undefined = labels[INSTEAD_OF] ? (await machine.list({ labels: all }))[0] : undefined;
    if (!made) {
      const point = (await points.get(checkpoint.point as PointId)) as OciPoint;
      const name = `${point.name || "machine"}-again`;
      const devices: Device[] = [];
      for (const device of point.shape.devices) {
        if (device.kind === "net") devices.push(await this.#net(name, device.name));
        else if (device.name !== "boot") devices.push(machine.device.block({ ...device, disk: await disk.copy(point.disks[device.name]!) }));
      }
      made = await machine.create({ name, labels: all, from: await image.point(point), devices });
    }
    crashPoint("undo-created");
    const { segments } = await this.#gateway.ledger();
    if (!segments.some((segment) => segment.machine === made.id)) {
      try {
        await this.#gateway.run({ do: "bind", checkpoint: checkpoint.id, machine: made.id });
      } catch (error) {
        // Refused, as after a commit: it must not stay. Unless it was bound and only the answer was lost.
        if (!(await this.#gateway.ledger()).segments.some((segment) => segment.machine === made.id)) {
          await this.#discard(made.id);
          throw error;
        }
      }
    }
    const running = await machine.until(made, "running");
    await this.#cut(made.id);
    return running;
  }

  /** A program that waited for an answer when the point was taken would wait for ever: the copy has another address,
   *  and nothing arrives on the old one. We close such connections, and it sees an ordinary network error. */
  async #cut(id: Machine["id"]): Promise<void> {
    // The machine is the agent's, who may have put anything in its place: we give it a few seconds, keep nothing it
    // writes and show none of it. It must not stop an undo, but we say so when it has not worked.
    const signal = AbortSignal.timeout(5_000);
    const drop = async (stream: AsyncIterable<unknown>): Promise<void> => {
      for await (const _ of stream);
    };
    const done = async (): Promise<boolean> => {
      const cut = await this.#client.machine.spawn(id, [CUT], { signal, timeout: 5 });
      await cut.end();
      const [exit] = await Promise.all([cut.exit, drop(cut.output), drop(cut.errors)]);
      return "code" in exit && exit.code === 0;
    };
    const late = new Promise<false>((say) => signal.addEventListener("abort", () => say(false), { once: true }));
    if (!(await Promise.race([done().catch(() => false), late]))) console.error(`Connections from before the checkpoint may still be open in ${id}: the program that closes them did not succeed`);
  }

  async #discard(id: string): Promise<void> {
    const { machine, network } = this.#client;
    const [found] = (await machine.list({ labels: { [LABEL]: "machine" } })).filter((each) => each.id === id);
    if (!found) return;
    if (found.phase !== "stopped") await machine.stop(found, { force: true, wait: true });
    await machine.remove(found, { disks: "all" });
    for (const device of found.devices) if (device.kind === "net") await network.remove(device.network);
  }
}
