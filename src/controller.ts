// Moves machines and the ledger together: start, checkpoint, undo, fork.
//
// virtax and the ledger cannot change in one step, so the ledger always goes first and every step can be done
// again: a controller killed anywhere is run again with the same words and finishes the work.
import type { Client, Device, Machine, OciPoint, PointId } from "virtax";
import type { Effect, Segment } from "./ledger.ts";
import type { Operator } from "./operator.ts";

const LABEL = "undo-for-agents";
/** On a machine made from a checkpoint: which one, and for which undone machine. How a rerun finds it. */
const FROM = "undo-from";
const INSTEAD_OF = "undo-instead-of";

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
    const made = await machine.create({
      name: options.name,
      labels: { [LABEL]: "machine" },
      from: await image.oci(options.image),
      devices: [await this.#net(options.name, "eth0")],
      ...(options.cpus ? { cpus: options.cpus } : {}),
      ...(options.memory ? { memory: options.memory } : {}),
      ...(options.args ? { args: options.args } : {}),
    });
    await this.#gateway.run({ do: "begin", machine: made.id });
    return machine.until(made, "running");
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
    return machine.until(made, "running");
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
