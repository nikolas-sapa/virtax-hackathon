// Every test leaves machines, points and disks behind, and after a few tests the server is too full for the next one.
//
//   leftovers.ts note FILE      writes down what is on the server now
//   leftovers.ts remove FILE    removes everything that has come since, and nothing that is in FILE
import { readFileSync, writeFileSync } from "node:fs";
import { type Client, connect } from "virtax";

const [verb, file] = process.argv.slice(2) as [string, string];
const ids = async ({ machine, point, disk, network }: Client): Promise<string[]> =>
  (await Promise.all([machine.list(), point.list(), disk.list(), network.list()])).flat().map(({ id }): string => id);

const client = await connect();
try {
  const { machine, point, disk, network, cluster } = client;
  const full = async (when: string): Promise<void> => {
    const { machines, memory, memoryUsed, pool, poolUsed } = await cluster.totals();
    const part = (used: unknown, all: unknown): string => `${(Number(used) / 2 ** 30).toFixed(1)} of ${(Number(all) / 2 ** 30).toFixed(1)} GiB`;
    console.log(`${when}: ${machines} machines, memory ${part(memoryUsed, memory)}, pool ${part(poolUsed, pool)}`);
  };
  if (verb === "note") writeFileSync(file, JSON.stringify(await ids(client)));
  else if (verb === "remove") {
    const before = new Set(JSON.parse(readFileSync(file, "utf8")) as string[]);
    const since = <Thing extends { id: string }>(things: readonly Thing[]): Thing[] => things.filter(({ id }) => !before.has(id));
    await full("the server after this test");
    const kept: string[] = [];
    const each = async <Thing extends { id: string }>(things: readonly Thing[], remove: (thing: Thing) => Promise<unknown>): Promise<void> => {
      for (const thing of since(things)) await remove(thing).catch((error: unknown) => kept.push(`${thing.id}: ${(error as Error).message}`));
    };
    // In this order: a machine uses its disks and its network.
    await each(await machine.list(), async (one) => {
      if (one.phase !== "stopped") await machine.stop(one, { force: true, wait: true });
      await machine.remove(one);
    });
    await each(await point.list(), (one) => point.remove(one));
    await each(await disk.list(), (one) => disk.remove(one));
    await each(await network.list(), (one) => network.remove(one));
    await full("and without what it left  ");
    if (kept.length) console.log(`could not be removed:\n  ${kept.join("\n  ")}`);
  } else throw new Error("leftovers.ts note|remove FILE");
} finally {
  await client.close();
}
