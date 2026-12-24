// The kill-tests' own shell, without a virtax: a test that ends early must say where, and on what.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

/** Runs `script` as a kill-test: with lib.sh, but without its last part, which asks a virtax what it holds. */
function run(script: string): { status: number | null; stdout: string; stderr: string } {
  const home = mkdtempSync(join(tmpdir(), "undo-"));
  try {
    const file = join(home, "some-test.sh");
    const [shared] = readFileSync(join(import.meta.dirname, "../killtests/lib.sh"), "utf8").split("# A test that passed takes");
    writeFileSync(join(home, "lib.sh"), shared!);
    writeFileSync(file, `TEST=some-test\nsource "$(dirname "$0")/lib.sh"\n${script}\necho "the end"\n`);
    return spawnSync("bash", [file], { encoding: "utf8", env: { ...process.env, RESULTS: join(home, "results") } });
  } finally {
    rmSync(home, { recursive: true });
  }
}

test("a kill-test that is cut short says so, and names the command", () => {
  const { status, stdout, stderr } = run('undo() { (exit 124); }\nmachine=$(undo start python)');
  assert.equal(status, 124);
  assert.doesNotMatch(stdout, /the end/);
  assert.match(stderr, /^STOPPED  some-test, line 4 of some-test\.sh: machine=\$\(undo start python\) \(it took longer than it may\)$/m);
});

test("a failure inside a function is told as well, and one that the test allows for is not", () => {
  assert.match(run("save() { false; }\nsave").stderr, /^STOPPED .*: false \(status 1\)$/m);
  const allowed = run('no() { false; }\nno || true\nif no; then :; fi\nuntil ! no; do :; done\nno &\nwait $! || true\nx=$(no; echo fine)\n[ "$x" = fine ]');
  assert.equal(allowed.status, 0);
  assert.equal(allowed.stderr, "");
  assert.match(allowed.stdout, /the end/);
});

test("the start of a machine has time to fetch its image, and nothing else may take that long", () => {
  assert.match(run('echo "$(limit start) $(limit checkpoint) $(limit back)"').stdout, /^240 100 60$/m);
});
