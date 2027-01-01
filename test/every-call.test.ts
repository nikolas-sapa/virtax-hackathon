// That no call to virtax is forgotten, here and in the other every-call tests.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { SCENES, breakAll, play } from "./every-call-scenes.ts";
import { places } from "./every-call.ts";

breakAll(["checkpoint", "checkpoint, and the save never gets ready", "checkpoint, and somebody undoes the machine meanwhile"]);

/** What a file calls of virtax and no scene breaks, and why. */
const NOT_BROKEN: Record<string, string> = {
  "src/controller.ts MiB": "a sum, and no call to virtax",
  "src/controller.ts this.#client.machine.device.net": "writes down what machine.create asks for, and no call to virtax",
  "src/controller.ts machine.device.block": "the same",
  "src/cli.ts GiB": "a sum, and no call to virtax",
  "src/cli.ts connect": "before it, nothing was done. The command ends with the error",
  "src/cli.ts client.close": "after it, nothing is done",
  "src/watcher.ts connect": "before it, nothing was done. The service is started again",
  "src/gateway.ts hostServiceRuntime": "before it, nothing was done. virtax starts the service again",
  "src/gateway.ts runtime.whoIs": "the gateway asks it, and not the controller: see gateway.test.ts",
  "src/journal.ts hostServiceRuntime": "before it, nothing was done. virtax starts the service again, as it does the gateway's",
  "src/journal.ts runtime.whoIs": "the journal asks it, and not the controller: see contact-journal.test.ts. The scenes run the controller, the gateway and the watcher, and not the journal; a call of its that never comes back leaves the line unwritten, which is silence, and docs/19 says what that is worth",
};

test("every place in src/ that calls virtax is broken in some scene, or it is said here why not", { timeout: 60_000 }, async (t) => {
  t.mock.method(console, "error", () => undefined);
  const reached = new Set<string>();
  for (const name of Object.keys(SCENES)) for (const place of (await play(name)).called) reached.add(place);
  const all = places();
  assert.deepEqual([...reached].filter((place) => !all.has(place)), [], "what was called is in the list");
  const left = [...all].filter(([place]) => !reached.has(place)).map(([place, called]) => `${place.split(":")[0]} ${called}`);
  assert.deepEqual(new Set(left), new Set(Object.keys(NOT_BROKEN)));
  t.diagnostic(`${all.size} places, ${reached.size} of them broken`);
});

test("every scene is in one of the every-call tests", () => {
  const tests = readdirSync(import.meta.dirname).filter((file) => /^every-call.*\.test\.ts$/.test(file));
  const text = tests.map((file) => readFileSync(join(import.meta.dirname, file), "utf8")).join("\n");
  for (const name of Object.keys(SCENES)) assert.equal(text.split(JSON.stringify(name)).length, 2, name);
});
