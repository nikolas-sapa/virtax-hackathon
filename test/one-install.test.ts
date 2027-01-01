// One install: the package carries the undo command, the packed tarball holds it, and the bin
// runs on its own — usage where there is no virtax, one line against no gateway.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const socket = join(tmpdir(), `undo-no-gateway-${process.pid}.sock`);

test("the bin runs as a command: usage with no words, one line against no gateway", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.equal(pkg.bin?.undo, "src/cli.ts");
  // Through its own shebang, the way an installed bin runs — not through node.
  const usage = spawnSync(join(root, "src/cli.ts"), [], { encoding: "utf8" });
  assert.match(usage.stderr, /^undo start NAME IMAGE/);
  assert.equal(usage.stdout, "");
  assert.equal(usage.status, 2);
  const away = spawnSync(join(root, "src/cli.ts"), ["ls"], { encoding: "utf8", env: { ...process.env, UNDO_SOCKET: socket } });
  assert.match(away.stderr, /^undo: the gateway does not answer \(ENOENT\)/);
  assert.equal(away.status, 1);
});

test("npm pack carries the bin and the scripts that set the gateway up", () => {
  const said = execFileSync("npm", ["pack"], { cwd: root, encoding: "utf8" });
  const tarball = join(root, said.trim().split("\n").at(-1)!);
  try {
    const listed = execFileSync("tar", ["-tzf", tarball], { encoding: "utf8" });
    assert.match(listed, /^package\/src\/cli.ts$/m);
    assert.match(listed, /^package\/infra\/up.sh$/m);
    assert.match(listed, /^package\/infra\/virtax-up.sh$/m);
  } finally {
    rmSync(tarball);
  }
});
