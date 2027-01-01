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

test("a canary the gateway saw is part of a PASS, and one it did not see forces UNKNOWN", () => {
  const seen = run(`nproc() { echo 4; }
: >"$RESULTS/$TEST.checks"
CANARY_IMAGE=stub-image
undo() { echo mach-1; }
vx() { echo wrote; }
inside() { printf '202 - {"status":"asked","effect_id":"eff_1"}'; }
( canary before || true; finish ) || true
cat "$RESULTS/some-test.json"`);
  assert.match(seen.stdout, /some-test: PASS$/m);
  assert.match(seen.stdout, /"pass": ?true/);
  assert.match(seen.stdout, /"seen_canaries": ?"2\/2"/);
});

test("a canary the gateway did not see is UNKNOWN, and never clean", () => {
  const unseen = run(`nproc() { echo 4; }
: >"$RESULTS/$TEST.checks"
CANARY_IMAGE=stub-image
undo() { echo mach-1; }
vx() { echo wrote; }
inside() { echo '502 - nothing was written down'; }
( canary before || true; finish ) || true
cat "$RESULTS/some-test.json"`);
  assert.match(unseen.stdout, /UNKNOWN\. The gateway did not see the canary \(0 of 2\), so nothing here is reported clean/);
  assert.match(unseen.stdout, /"pass": ?false/);
  assert.match(unseen.stdout, /"seen_canaries": ?"0\/2"/);
});

test("the screen of the demo cannot take the keys that a person presses for the demo", { skip: process.platform !== "linux" && "setsid is there on Linux only" }, () => {
  const home = mkdtempSync(join(tmpdir(), "undo-"));
  try {
    // The real sudo listens to the terminal it is started from, and each key goes to it or to the demo, by chance.
    const sudo = 'if [ "$1" = kill ]; then shift; kill "$@"; exit; fi\nif { : </dev/tty; } 2>/dev/null; then echo yes; else echo no; fi >"$RESULTS/hears"\nexec sleep 30';
    for (const [name, script] of Object.entries({ sudo, curl: "exit 0" })) writeFileSync(join(home, name), `#!/bin/bash\n${script}\n`, { mode: 0o755 });
    const script = `: </dev/tty && echo "a person is here"; source ${JSON.stringify(join(import.meta.dirname, "../demo/stage.sh"))}; screen_of a b`;
    const { stdout } = spawnSync("python3", ["-c", 'import pty, sys; pty.spawn(["bash", "-c", sys.argv[1]])', script], { encoding: "utf8", timeout: 20_000, env: { ...process.env, PATH: `${home}:${process.env["PATH"]}`, RESULTS: home } });
    assert.match(stdout, /a person is here/);
    assert.equal(readFileSync(join(home, "hears"), "utf8"), "no\n");
  } finally {
    rmSync(home, { recursive: true });
  }
});
