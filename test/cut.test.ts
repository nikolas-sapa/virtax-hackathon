// guest/cut.c, on a network of its own whose address changes, as that of a copy does. It needs Linux and root for that.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

const root = (...command: string[]): string => execFileSync("sudo", ["-n", ...command], { encoding: "utf8" });

test("old connections are closed also when the new address comes late", { skip: process.platform !== "linux" && "it is a program for Linux" }, async (t) => {
  const home = mkdtempSync(join(tmpdir(), "undo-cut-"));
  const cut = join(home, "cut");
  execFileSync("gcc", ["-std=gnu17", "-Wall", "-Wextra", "-Werror", "-o", cut, join(import.meta.dirname, "../guest/cut.c")]);
  const space = `undo-${process.pid}`;
  root("ip", "netns", "add", space);
  t.after(() => {
    // When the test failed, the program still waits, and the test runner would wait for it.
    root("sh", "-c", `ip netns pids ${space} | xargs -r kill`);
    root("ip", "netns", "del", space);
    rmSync(home, { recursive: true });
  });
  const inside = (...command: string[]): string[] => ["-n", "ip", "netns", "exec", space, ...command];
  const ip = (...command: string[]): string => root("ip", "-n", space, ...command);
  ip("link", "set", "lo", "up");
  ip("link", "add", "eth0", "type", "dummy");
  ip("link", "set", "eth0", "up");
  ip("address", "add", "10.9.0.2/24", "dev", "eth0");

  // A program that waits for an answer, without a time limit.
  const code = `const net = require("node:net");
    const server = net.createServer(() => {}).listen(80, "10.9.0.2", () => {
      const waits = net.connect({ port: 80, host: "10.9.0.2", localAddress: "10.9.0.2" }, () => console.log("waits"));
      waits.on("close", () => { console.log("let go"); process.exit(); }).on("error", () => {});
      waits.resume();
    });`;
  const program = spawn("sudo", inside(process.execPath, "-e", code), { stdio: ["ignore", "pipe", "inherit"] });
  const ended = once(program, "exit");
  assert.match(String((await once(program.stdout, "data"))[0]), /waits/);

  const helper = spawn("sudo", inside(cut, "10.9.0.3"), { stdio: ["ignore", "pipe", "inherit"] });
  const closed = once(helper.stdout, "data");
  await sleep(300);
  ip("address", "add", "10.9.0.3/24", "dev", "eth0");
  await sleep(300);
  assert.equal(helper.exitCode, null, "it also waits for the old address to go");
  ip("address", "del", "10.9.0.2/24", "dev", "eth0");
  ip("address", "replace", "10.9.0.3/24", "dev", "eth0");
  assert.equal(Number((await closed)[0]), 2, "both ends of the connection are in this network");
  await ended;

  const never = spawn("sudo", inside(cut, "10.9.0.9"), { stdio: "ignore" });
  assert.equal((await once(never, "exit"))[0], 1, "an address that never comes is said, for something may still wait");
});
