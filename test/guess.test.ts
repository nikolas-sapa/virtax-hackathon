// The relay inside the machine, against the real gateway doors and a receiver of its own: a program that knows
// nothing of us asks once, is held, and is told the truth without an error, whatever happens to the gateway in
// between. What a COPY of a machine does is a matter of virtax: killtest 6 does that part on a real machine.
//
// Needs python3; without one the file says so and moves on.
import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import https from "node:https";
import { type AddressInfo, connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { connect as tlsConnect } from "node:tls";
import { operator } from "../src/operator.ts";

const SITE = "api.payments.example";
const GUESS = '{"status":"paid"}';
const DECLINED = '{"status":"declined"}';
const PAID = '{"status":"paid"}';
const BAD = "4000000000000002";
const GOOD = "4242424242424242";

let python: string | undefined;
for (const name of ["python3", "python"]) {
  try {
    execFileSync(name, ["--version"]);
    python = name;
    break;
  } catch { /* not here */ }
}

async function setUp(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "undo-guess-"));
  execFileSync(join(import.meta.dirname, "../infra/certificates.sh"), [home, SITE]);
  const arrived: { key: string | undefined; body: string }[] = [];
  const receiver = createServer(async (asked, response) => {
    let body = "";
    for await (const chunk of asked) body += String(chunk);
    arrived.push({ key: asked.headers["idempotency-key"] as string | undefined, body });
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ status: (JSON.parse(body) as { card: string }).card === BAD ? "declined" : "paid" }));
  });
  await new Promise<void>((done) => receiver.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`;
  const routes = JSON.stringify({ [SITE]: { url, guess: GUESS } });

  const gate = 9400;
  let gateway: ChildProcess | undefined;
  const startGateway = (): ChildProcess =>
    spawn(process.execPath, [join(import.meta.dirname, "gateway-process.ts"), home, routes, String(gate)], { stdio: ["ignore", "pipe", "inherit"] });
  const up = async (): Promise<void> => {
    for (let tries = 0; ; tries++) {
      const child = startGateway();
      try {
        await new Promise<void>((done, failed) => {
          const clock = setTimeout(() => failed(new Error("the gateway did not listen")), 3_000).unref();
          child.stdout!.once("data", () => { clearTimeout(clock); done(); });
          child.once("exit", () => failed(new Error("the gateway ended before it listened")));
        });
        gateway = child;
        return;
      } catch {
        child.kill("SIGKILL");
        if (tries > 20) throw new Error("the gateway would not start");
        await new Promise((done) => setTimeout(done, 500));
      }
    }
  };
  await up();
  t.after(() => {
    gateway?.kill("SIGKILL");
    receiver.close();
    rmSync(home, { recursive: true });
  });
  const operate = operator(join(home, "operator.sock"));

  const listener = createServer();
  await new Promise<void>((done) => listener.listen(0, "127.0.0.1", done));
  const relayPort = (listener.address() as AddressInfo).port;
  listener.close();
  // The gateway's second door is where a website's name answers: the relay asks the gateway there.
  const relay = spawn(python!, [
    join(import.meta.dirname, "../guest/relay.py"), `127.0.0.1:${gate + 1}`,
    join(home, "site.pem"), join(home, "site.key"), join(home, "ca.pem"), `127.0.0.1:${relayPort}`,
  ]);
  const said: string[] = [];
  relay.stderr!.on("data", (chunk: Buffer) => said.push(String(chunk)));
  t.after(() => relay.kill("SIGKILL"));
  while (!said.join("").includes("listens on")) await new Promise((done) => setTimeout(done, 20));

  /** A program that knows nothing of us: it asks once, waits without a time limit, and prints the answer.
   *  It says the website's name, as a program in the machine does, where /etc/hosts points it at the relay. */
  const program = (machine: string, card: string) => {
    const child = spawn(python!, ["-c", `
import http.client, json, os, socket, ssl
class Client(http.client.HTTPSConnection):
    def __init__(self, where, port, name, context):
        super().__init__(name, context=context)
        self.where, self.rport = where, port
    def connect(self):
        self.sock = self._context.wrap_socket(socket.create_connection((self.where, self.rport)), server_hostname=self.host)
call = Client(os.environ["WHERE"], int(os.environ["PORT"]), os.environ["SITE"], ssl.create_default_context(cafile=os.environ["CA"]))
call.request("POST", "/v1/charges", json.dumps({"card": os.environ["CARD"]}).encode(), {"Content-Type": "application/json", "x-test-machine": os.environ["MACHINE"]})
print(call.getresponse().read().decode(), flush=True)
`], { env: { ...process.env, PORT: String(relayPort), WHERE: "127.0.0.1", SITE, CARD: card, MACHINE: machine, CA: join(home, "ca.pem") } });
    const printed: string[] = [];
    const problems: string[] = [];
    child.stdout.on("data", (chunk: Buffer) => printed.push(String(chunk)));
    child.stderr.on("data", (chunk: Buffer) => problems.push(String(chunk)));
    return {
      printed,
      problems,
      answer: async (): Promise<string> =>
        new Promise<string>((done, failed) => {
          const clock = setTimeout(() => failed(new Error("the program never got its answer")), 30_000);
          const poll = setInterval(() => {
            const text = printed.join("");
            if (text) { clearTimeout(clock); clearInterval(poll); done(text); }
          }, 50);
        }),
    };
  };
  return { operate, up, die: () => gateway?.kill("SIGKILL"), said, arrived, program, relay, relayPort, ca: join(home, "ca.pem") };
}

const soon = (ms = 20): Promise<void> => new Promise((done) => setTimeout(done, ms));

test("the relay hands the truth to a program that asked once, after the gateway died", { skip: python === undefined ? "no python3 here" : false }, async (t) => {
  const { operate, up, die, said, arrived, program, relay } = await setUp(t);
  const one = program("a", BAD);
  await operate.run({ do: "begin", machine: "a" });
  while ((await operate.ledger()).effects.length === 0) await soon();

  // The relay stands still from here, as in a machine that was saved, until everything has happened. Meanwhile the
  // gateway dies as a power cut would, and its connection with it: the relay asks again, with the same key.
  relay.kill("SIGSTOP");
  die();
  await up();
  const closed = await operate.run({ do: "close-gate", machine: "a" });
  assert.ok(closed.event?.is === "gate-closed");
  await operate.run({ do: "seal", machine: "a", ticket: closed.event.ticket, point: "p" });
  const checkpoint = (await operate.ledger()).segments.findLast((segment) => segment.state === "sealed")!.id;
  const { manifest } = await operate.checkpoint(checkpoint);
  await operate.run({ do: "commit", checkpoint, manifest });
  relay.kill("SIGCONT");

  const wanted = await one.answer();
  assert.equal(wanted.trim(), DECLINED, "the same program printed the true answer, without an error");
  assert.deepEqual(one.problems, [], "and no error of its own");
  assert.equal(arrived.length, 1, "the payment company was asked once");
  const [effect] = (await operate.ledger()).effects;
  const key = /key (\S+)/.exec(said.join(""))?.[1];
  assert.ok(key !== undefined && key === effect!.key, "and the relay asked again with the key it kept in its memory");
  assert.equal(effect!.verdict, "wrong");
  assert.match(said.join(""), /went on [\d.]+ ms after the answer/, "and the relay measured the wait");
});

test("one relay holds several programs of a machine at once, each with a key of its own", { skip: python === undefined ? "no python3 here" : false }, async (t) => {
  const { operate, said, arrived, program } = await setUp(t);
  await operate.run({ do: "begin", machine: "a" });
  const one = program("a", GOOD);
  const two = program("a", GOOD.replace("2", "3"));
  while ((await operate.ledger()).effects.length < 2) await soon();
  const keys = [...said.join("").matchAll(/key (\S+)/g)].map((found) => found[1]!);
  assert.equal(new Set(keys).size, 2, "each request was given a key of its own");

  // Both wait, one connection each, until the machine is saved; then both are answered at once.
  const closed = await operate.run({ do: "close-gate", machine: "a" });
  assert.ok(closed.event?.is === "gate-closed");
  await operate.run({ do: "seal", machine: "a", ticket: closed.event.ticket, point: "p" });
  assert.equal((await one.answer()).trim(), PAID);
  assert.equal((await two.answer()).trim(), PAID);
  assert.deepEqual(arrived, [], "the website has heard nothing");

  const checkpoint = (await operate.ledger()).segments.findLast((segment) => segment.state === "sealed")!.id;
  const { manifest } = await operate.checkpoint(checkpoint);
  await operate.run({ do: "commit", checkpoint, manifest });
  while (arrived.length < 2) await soon();
  assert.equal(new Set(arrived.map(({ key }) => key)).size, 2, "the company heard each charge once");
  for (const effect of (await operate.ledger()).effects) assert.equal(effect.verdict, "right");
});

test("a program that keeps its connection, and sends its request in pieces, loses nothing", { skip: python === undefined ? "no python3 here" : false }, async (t) => {
  const { operate, relayPort, ca } = await setUp(t);
  await operate.run({ do: "begin", machine: "a" });
  // As Node does by itself: it asks again on the same connection when it may.
  const client = spawn(process.execPath, ["--input-type=module", "-e", `
    import https from "node:https";
    const agent = new https.Agent({ keepAlive: true, maxSockets: 1 });
    const ask = (card) => new Promise((done, failed) => {
      https.request({ host: "127.0.0.1", port: ${relayPort}, servername: "${SITE}", path: "/v1/charges", method: "POST", agent, headers: { host: "${SITE}", "x-test-machine": "a", ...(card === "2" ? { "transfer-encoding": "chunked" } : {}) } },
        async (response) => { let text = ""; for await (const chunk of response) text += chunk; done(response.headers.connection + " " + text.trim()); }).once("error", failed).end(JSON.stringify({ card }));
    });
    console.log(await ask("1"));
    console.log(await ask("2"));
  `], { env: { ...process.env, NODE_EXTRA_CA_CERTS: ca }, stdio: ["ignore", "pipe", "inherit"] });
  let printed = "";
  client.stdout.on("data", (chunk: Buffer) => (printed += String(chunk)));
  const ended = new Promise((done) => client.once("close", done));
  for (let count = 1; count <= 2; count++) {
    while ((await operate.guesses()).save.length === 0) {
      assert.equal(client.exitCode, null, `it ended early, and printed: ${printed}`);
      await soon();
    }
    assert.deepEqual((await operate.ledger()).effects.map(({ body }) => body), ['{"card":"1"}', '{"card":"2"}'].slice(0, count));
    const closed = await operate.run({ do: "close-gate", machine: "a" });
    assert.ok(closed.event?.is === "gate-closed");
    await operate.run({ do: "seal", machine: "a", ticket: closed.event.ticket, point: "p" });
  }
  await ended;
  assert.equal(printed, `close ${PAID}\nclose ${PAID}\n`);
});

/** What a program gets that sends `size` bytes through the relay: the status, or that nothing came. */
const sendMany = (port: number, ca: string, size: number, ms = 5_000): Promise<string> =>
  new Promise((done) => {
    const client = spawn("curl", ["-s", "-m", String(ms / 1_000), "-o", "/dev/null", "-w", "%{http_code}", "--cacert", ca, "--resolve", `${SITE}:${port}:127.0.0.1`, "-H", "x-test-machine: a", "--data-binary", "@-", `https://${SITE}:${port}/v1/charges`]);
    let said = "";
    client.stdout.on("data", (chunk: Buffer) => (said += String(chunk)));
    client.once("close", () => done(said));
    client.stdin.on("error", () => {}).end(Buffer.alloc(size, "x"));
  });

test("a request that is too large is refused, and the program does not wait for ever", { skip: python === undefined ? "no python3 here" : false }, async (t) => {
  const { operate, relayPort, ca } = await setUp(t);
  await operate.run({ do: "begin", machine: "a" });
  for (const size of [300_000, 20_000_000]) assert.equal(await sendMany(relayPort, ca, size), "413", `${size} bytes`);
  assert.equal((await operate.ledger()).effects.length, 0);
});

test("a program that connects and says nothing does not keep the others from the relay", { skip: python === undefined ? "no python3 here" : false }, async (t) => {
  const { operate, relayPort, program } = await setUp(t);
  await operate.run({ do: "begin", machine: "a" });
  const silent = connect(relayPort, "127.0.0.1").on("error", () => {});
  t.after(() => silent.destroy());
  await new Promise((done) => silent.once("connect", done));
  await soon(200);
  program("a", GOOD);
  const until = Date.now() + 3_000;
  while ((await operate.ledger()).effects.length === 0 && Date.now() < until) await soon();
  assert.equal((await operate.ledger()).effects.length, 1, "the other program's request is held");
});

test("half a request, from a program that died while it sent, is never held", { skip: python === undefined ? "no python3 here" : false }, async (t) => {
  const { operate, relayPort, ca } = await setUp(t);
  await operate.run({ do: "begin", machine: "a" });
  for (const half of ["content-length: 100\r\n\r\neuros=5", "transfer-encoding: chunked\r\n\r\n64\r\neuros=5", "content-length: -1\r\n\r\neuros=5"])
    for (let times = 0; times < 10; times++)
      await new Promise<void>((done) => {
        const socket = tlsConnect({ host: "127.0.0.1", port: relayPort, servername: SITE, ca: readFileSync(ca) }, () => socket.end(`POST /v1/charges HTTP/1.1\r\nhost: ${SITE}\r\nx-test-machine: a\r\n${half}`));
        socket.on("error", () => {}).once("close", () => done()).resume();
      });
  await soon(500);
  assert.deepEqual((await operate.ledger()).effects, []);
});

test("a hundred programs that ask at the same moment are all held, and all answered", { skip: python === undefined ? "no python3 here" : false }, async (t) => {
  const { operate, relayPort, ca } = await setUp(t);
  await operate.run({ do: "begin", machine: "a" });
  const ask = (order: number): Promise<string> =>
    new Promise((done) => {
      https.request({ host: "127.0.0.1", port: relayPort, servername: SITE, ca: readFileSync(ca), agent: false, method: "POST", path: "/v1/charges", headers: { host: SITE, "x-test-machine": "a" } }, async (response) => {
        let text = "";
        for await (const chunk of response) text += String(chunk);
        done(`${response.statusCode} ${text.trim()}`);
      }).once("error", (error) => done(error.message)).end(JSON.stringify({ order }));
    });
  const all = Promise.all(Array.from({ length: 100 }, (_, order) => ask(order)));
  const until = Date.now() + 10_000;
  while ((await operate.ledger()).effects.length < 100 && Date.now() < until) await soon(50);
  const closed = await operate.run({ do: "close-gate", machine: "a" });
  assert.ok(closed.event?.is === "gate-closed");
  await operate.run({ do: "seal", machine: "a", ticket: closed.event.ticket, point: "p" });
  assert.deepEqual([...new Set(await all)], [`200 ${PAID}`]);
  assert.equal((await operate.ledger()).effects.length, 100, "each of them once");
});
