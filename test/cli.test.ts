// The command line, against the real gateway doors: what a person sees who mistypes, or has no gateway.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { operator } from "../src/operator.ts";

const undo = (socket: string, ...words: string[]) =>
  spawnSync(process.execPath, [join(import.meta.dirname, "../src/cli.ts"), ...words], { env: { PATH: process.env["PATH"], UNDO_SOCKET: socket }, encoding: "utf8" });

test("a mistake is answered in one line, and with an exit code that a script can see", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "undo-cli-"));
  const gateway = spawn(process.execPath, [join(import.meta.dirname, "gateway-process.ts"), home, "{}"], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => {
    gateway.kill("SIGKILL");
    rmSync(home, { recursive: true });
  });
  await new Promise((done) => gateway.stdout.once("data", done));
  const socket = join(home, "operator.sock");
  for (const [words, said] of [
    [["review", "cp_999"], /^undo: the gateway refused: there is no checkpoint cp_999\n$/],
    [["review", "../ledger"], /^undo: the gateway refused: not-found\n$/],
    [["commit", "cp_999", "eff_1"], /^undo: the gateway refused: .*cp_999\n$/],
    [["settle", "eff_9", "sent"], /^undo: the gateway refused: there is no effect eff_9\n$/],
    [["pass", "eff_9"], /^undo: the gateway refused: there is no effect eff_9\n$/],
    [["refuse", "eff_9", "too", "much"], /^undo: the gateway refused: there is no effect eff_9\n$/],
    [["refuse", "eff_9", "too", "much", "--always"], /^undo: the gateway refused: there is no effect eff_9\n$/],
    [["allow", "eff_9"], /^undo: the gateway refused: there is no effect eff_9\n$/],
    [["refuse", "eff_9", ""], /^undo: the gateway refused: a no needs a reason.*\n$/],
    [["back", "m", "cp_1"], /^undo: no API was given.*\n$/],
    [["forget", "m"], /^undo: no API was given.*\n$/],
  ] as const) {
    const { status, stderr } = undo(socket, ...words);
    assert.match(stderr, said, words.join(" "));
    assert.equal(status, 1, words.join(" "));
  }
  for (const words of [[], ["bogus"], ["commit", "cp_1"], ["commit", "cp_1", "nothing", "cp_2"], ["settle", "eff_1", "maybe"], ["refuse", "eff_1"], ["refuse", "eff_1", "--always"], ["allow"], ["forget"], ["start", "a", "image", "--cpus=4"], ["start", "a", "image", "--memory", "much"], ["start", "--cpus", "2", "a", "image"]]) {
    const { status, stderr } = undo(socket, ...words);
    assert.match(stderr, /^undo start NAME IMAGE/, words.join(" "));
    assert.equal(status, 2, words.join(" "));
  }
  const empty = undo(socket, "ls");
  assert.deepEqual([empty.status, empty.stdout, empty.stderr], [0, "", ""], "nothing was started yet");
  await operator(socket).run({ do: "begin", machine: "m" });
  assert.deepEqual(JSON.parse(undo(socket, "review", "cp_1", "--json").stdout), { releases: [], manifest: "nothing", atOnce: {}, refusedAgain: [], waits: [], asked: [] }, "a script reads all that a person sees");
  const away = undo(join(home, "nothing.sock"), "ls");
  assert.match(away.stderr, /^undo: the gateway does not answer \(ENOENT\).*\n$/);
  assert.equal(away.status, 1);
});

test("a fork and a checkpoint of a machine that is not there are refused in one line", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "undo-refuse-"));
  const gateway = spawn(process.execPath, [join(import.meta.dirname, "gateway-process.ts"), home, "{}"], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => {
    gateway.kill("SIGKILL");
    rmSync(home, { recursive: true });
  });
  await new Promise((done) => gateway.stdout.once("data", done));
  const socket = join(home, "operator.sock");
  for (const words of [["fork", "nosuchmachine"], ["checkpoint", "nosuchmachine"]]) {
    const said = undo(socket, ...words);
    assert.equal(said.status, 1, words.join(" "));
    assert.equal(said.stderr.trim().split("\n").length, 1, `${words.join(" ")} said ${said.stderr.length} rows: ${said.stderr}`);
  }
});
test("blame names the request that was the mistake, and who it was told to", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "undo-blame-"));
  t.after(() => rmSync(home, { recursive: true }));
  const gateway = spawn(process.execPath, [join(import.meta.dirname, "gateway-process.ts"), home, JSON.stringify({ "api.payments.example": { url: "http://127.0.0.1:1/v1/charges" } }), "", "api.payments.example"], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => gateway.kill("SIGKILL"));
  const door = await new Promise<string>((done) => gateway.stdout!.once("data", (rows) => done(String(rows).trim())));
  const socket = join(home, "operator.sock");
  await operator(socket).run({ do: "begin", machine: "shop" });
  // The shop asks for a payment, and it is held; a person blames it before it is committed.
  const asked = spawnSync("curl", ["-s", "--resolve", `api.payments.example:${door}:127.0.0.1`, "-H", "x-test-machine: shop", "-H", "Idempotency-Key: order-7", "--data-binary", '{"order":7}', `http://api.payments.example:${door}/v1/charges`], { encoding: "utf8" });
  assert.equal(asked.status, 0, asked.stderr);
  const { effect_id } = JSON.parse(asked.stdout) as { effect_id: string };
  const said = undo(socket, "blame", effect_id);
  assert.match(said.stdout, new RegExp(effect_id));
  // An effect that is not in the journal is said in one line, and nothing is blamed.
  assert.match(undo(socket, "blame", "eff_9").stderr, /^undo: there is no effect eff_9\n$/);
});
