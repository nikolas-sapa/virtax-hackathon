import assert from "node:assert/strict";
import { type AddressInfo, type Socket, connect, createServer } from "node:net";
import { type TestContext, test } from "node:test";
import { Lines, hungUp } from "../src/lines.ts";
import { deliver } from "../src/sender.ts";

const listen = async (t: TestContext, on: (socket: Socket) => void): Promise<number> => {
  const server = createServer(on);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  return (server.address() as AddressInfo).port;
};

test("a program that hangs up while it waits is let go at once, with all it sent", async (t) => {
  const lines = new Lines();
  const waited = Promise.withResolvers<boolean>();
  const port = await listen(t, (socket) => {
    lines.follow(socket.resume(), 1_000);
    lines.until(() => hungUp(socket), 5_000).then(waited.resolve, waited.reject);
  });
  const began = performance.now();
  connect(port, "127.0.0.1").on("connect", function (this: Socket) { this.destroy(); });
  assert.equal(await waited.promise, true);
  assert.ok(performance.now() - began < 1_000);
});

test("no answer of a receiver can hold up the ones after it", async (t) => {
  const effect = { id: "eff_1", segment: "cp_1", machine: "a", key: "k", route: "pay", body: "{}", state: "sending" } as const;
  for (const [answer, as] of [
    ["HTTP/1.1 101 Switching Protocols\r\nconnection: upgrade\r\nupgrade: x\r\n\r\n", "unknown"],
    ["HTTP/1.1 100 Continue\r\n\r\n", "unknown"],
    ["HTTP/1.1 200 OK\r\ncontent-length: 9\r\n\r\nhalf", "unknown"],
    ["nonsense", "unknown"],
    ["HTTP/1.1 302 Found\r\nlocation: /elsewhere\r\ncontent-length: 0\r\n\r\n", "unknown"],
    ["HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nok", "sent"],
  ] as const) {
    const port = await listen(t, (socket) => void socket.on("error", () => {}).once("data", () => socket.write(answer)));
    const late = new Promise((done) => setTimeout(done, 3_000, { as: "it hangs" }).unref());
    assert.equal(((await Promise.race([deliver({ url: `http://127.0.0.1:${port}/` }, effect, 300), late])) as { as: string }).as, as, answer);
  }
});
