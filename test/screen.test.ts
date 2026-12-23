import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { screen, view } from "../demo/screen.ts";
import { GUESS } from "../src/controller.ts";
import { type Command, type Event, decide, empty, evolve, manifestOf } from "../src/ledger.ts";

function books() {
  const ledger = empty();
  const run = (command: Command): Event => {
    const event = decide(ledger, command)!;
    evolve(ledger, event);
    return event;
  };
  const ask = (machine: string, key: string): Event => run({ do: "ask", machine, key, route: "charge", body: `{"order":"${key}"}` });
  const checkpoint = (machine: string, label: string): string => {
    const id = ledger.open.get(machine)!;
    const { ticket } = run({ do: "close-gate", machine }) as Event & { is: "gate-closed" };
    run({ do: "seal", machine, ticket, point: `point-${id}`, label });
    return id;
  };
  const now = () => view([...ledger.segments.values()], [...ledger.effects.values()]);
  const short = () => now()?.copies.map(({ label, fate, effects }) => [label, fate, effects.map(({ body, state, before }) => `${(JSON.parse(body) as { order: string }).order} ${state}${before ? " before" : ""}`)]);
  return { ledger, run, ask, checkpoint, now, short };
}

test("the screen follows copies from the first one to the one that is kept", () => {
  const { ledger, run, ask, checkpoint, now, short } = books();
  assert.equal(now(), null);
  run({ do: "begin", machine: "shop" });
  ask("shop", "a");
  const jammed = checkpoint("shop", "jammed");
  assert.equal(now(), null, "the shop itself is not a copy");
  for (const machine of ["one", "two"]) run({ do: "bind", checkpoint: jammed, machine });
  ask("two", "b");
  assert.equal(now()!.label, "jammed");
  assert.deepEqual(short(), [["", "waiting", ["a held before"]], ["", "waiting", ["a held before", "b held"]]]);

  checkpoint("one", "restart");
  const good = checkpoint("two", "read-comma");
  run({ do: "commit", checkpoint: good, manifest: manifestOf(ledger, good) });
  assert.deepEqual(short(), [["restart", "given up", []], ["read-comma", "kept", ["a approved before", "b approved"]]]);

  run({ do: "begin", machine: "another-shop" });
  assert.equal(now(), null, "a new run begins with an empty screen");
});

test("a copy that is put back after a wrong guess is still the same copy, under its own name", () => {
  const { ledger, run, checkpoint, now, short } = books();
  const buy = (machine: string, order: string): string => (run({ do: "ask", machine, route: "pay.example", body: `{"order":"${order}"}`, web: { method: "POST", path: "/v1/charges", headers: {} }, guess: "{}" }) as Event & { is: "asked" }).effect;
  run({ do: "begin", machine: "shop" });
  const jammed = checkpoint("shop", "jammed");
  for (const machine of ["one", "two"]) run({ do: "bind", checkpoint: jammed, machine });
  const [good, bad] = [buy("one", "a"), buy("one", "b")];
  const asked = checkpoint("one", GUESS);
  buy("one", "c");
  assert.deepEqual(short()![0]!.slice(0, 2), ["", "waiting"], "a save for a guess gives no name");
  const kept = checkpoint("one", "read-comma");
  run({ do: "commit", checkpoint: kept, manifest: manifestOf(ledger, kept) });
  for (const effect of [good, bad]) {
    run({ do: "send", effect });
    run({ do: "settle", effect, as: effect === good ? "sent" : "rejected", answer: "{}", verdict: effect === good ? "right" : "wrong" });
  }
  run({ do: "undo", machine: "one", checkpoint: asked });
  run({ do: "bind", checkpoint: asked, machine: "one again", insteadOf: "one" });
  buy("one again", "d");
  checkpoint("one again", "final");
  assert.equal(now()!.label, "jammed");
  assert.deepEqual(short(), [["read-comma", "kept", ["a sent", "b rejected", "d held"]], ["", "given up", []]]);
  assert.deepEqual(now()!.copies.map(({ rewinds }) => rewinds), [1, 0]);
  assert.equal(now()!.copies[0]!.effects[0]!.what, "charges");
});

test("a copy that waits shows only what a commit would still send", () => {
  const { ledger, run, ask, checkpoint, short } = books();
  run({ do: "begin", machine: "shop" });
  const { effect } = ask("shop", "a") as Event & { is: "asked" };
  const start = checkpoint("shop", "start");
  run({ do: "commit", checkpoint: start, manifest: manifestOf(ledger, start) });
  run({ do: "send", effect });
  run({ do: "settle", effect, as: "sent", answer: "ok" });
  run({ do: "bind", checkpoint: start, machine: "one" });
  ask("one", "b");
  assert.deepEqual(short(), [["", "waiting", ["b held"]]]);
});

test("it can only be read, by a browser on this machine, and says when the gateway is away", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "undo-"));
  const log = join(home, "paid.jsonl");
  let away = false;
  const server = createServer(screen(async () => {
    if (away) throw new Error("it is gone");
    return { segments: [], effects: [] };
  }, log));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => { server.close(); rmSync(home, { recursive: true }); });
  const { port } = server.address() as AddressInfo;
  const get = (path: string, options: { method?: string; host?: string } = {}) =>
    new Promise<{ status: number; body: string }>((done, failed) => {
      request({ port, host: "127.0.0.1", path, method: options.method ?? "GET", headers: { host: options.host ?? `127.0.0.1:${port}` } }, async (response) => {
        let body = "";
        for await (const chunk of response) body += String(chunk);
        done({ status: response.statusCode!, body });
      }).once("error", failed).end();
    });
  const state = async () => JSON.parse((await get("/state")).body) as { at: string };
  const first = await state();
  assert.deepEqual({ ...first, at: "" }, { view: null, at: "", trouble: "", paid: null, declined: [] });
  writeFileSync(log, '{"order":1}\n{"order":2}\n');
  writeFileSync(`${log}.declined`, '{"order":3}\n');
  away = true;
  assert.deepEqual(await state(), { view: null, at: first.at, trouble: "it is gone", paid: ['{"order":1}', '{"order":2}'], declined: ['{"order":3}'] });
  assert.equal((await get("/")).status, 200);
  assert.equal((await get("/run", { method: "POST" })).status, 403);
  assert.equal((await get("/state", { host: "evil.example" })).status, 403);
});
