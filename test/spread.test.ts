// The screen of the demo with four machines (demo/spread.ts), at each step of kill-test 15 and for each pick.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { served } from "../demo/screen.ts";
import { PAGE, type Story, stateOf } from "../demo/spread.ts";
import { answersIn } from "../killtests/claude.ts";
import { next } from "../killtests/pick/model.ts";
import { job, orders } from "../killtests/pick/orders.ts";
import { spread } from "./a-spread.ts";

function folder(t: TestContext): string {
  const home = mkdtempSync(join(tmpdir(), "undo-"));
  t.after(() => rmSync(home, { recursive: true }));
  return home;
}
/** Each cell in a word: what it believes, and what is wrong with that. */
const cells = ({ lines }: Story): string[] => lines.map((line) => line.cells.map((cell) => (cell ? `${cell.is}${cell.false ? ` ${cell.false}` : ""}` : "-")).join(" | "));

const PICKS = [
  { pick: 1, back: [1, 1, 1, 1], spread: ["paid it | acted it | acted it | -", "paid after | acted after | - | -", "paid after | - | - | acted after"], end: ["refused | - | - | -", "paid | acted | - | -", "paid | - | - | acted"] },
  { pick: 2, back: [1, 1, 0, 1], spread: ["paid | acted | acted | -", "paid it | acted it | - | -", "paid after | - | - | acted after"], end: ["paid | acted | acted | -", "refused | - | - | -", "paid | - | - | acted"] },
  { pick: 3, back: [1, 0, 0, 1], spread: ["paid | acted | acted | -", "paid | acted | - | -", "paid it | - | - | acted it"], end: ["paid | acted | acted | -", "paid | acted | - | -", "refused | - | - | -"] },
];
for (const { pick, back, spread: far, end } of PICKS)
  test(`the bank refuses order ${pick}: the screen shows who could have heard, those go back and no other, and what was false is gone`, (t) => {
    const home = folder(t);
    const { play, books, log, backs } = spread(pick, home);
    const now = (): Story => stateOf(home)(books());
    assert.equal(now().phase, "not started");
    const phases: string[] = [];
    let reached: boolean[] = [];
    for (const step of play()) {
      const story = now();
      if (phases.at(-1) !== story.phase) phases.push(story.phase);
      // Before a person has picked nobody can know what is false, and nothing has left.
      if (story.picked === null) {
        assert.ok(cells(story).every((line) => !/it|after/.test(line)), step);
        assert.deepEqual(log, []);
      }
      if (step === "shop waits for 1") assert.deepEqual([story.lines[0]!.cells[0], story.columns[0]!.now], [null, "saving"], "it has not been told yet, and a save is shown as a wait");
      if (step === "a person has picked") {
        assert.deepEqual(cells(story), far);
        assert.equal(story.phase, "picked");
        reached = story.columns.map((column) => column.reached);
      }
      if (step === "the bank said no") assert.deepEqual([story.phase, cells(story)], ["going back", far], "they believe it until they are back");
      if (/ is (gone|starting)$/.test(step)) {
        const at = ["shop", "warehouse", "buyer", "workshop"].indexOf(step.split(" ")[0]!);
        assert.deepEqual([story.columns[at]!.now, story.columns[at]!.backs, story.phase], ["gone", 0, "going back"], `${step}, so nothing runs there`);
        assert.ok(cells(story).every((line) => !/it|after/.test(line.split(" | ")[at]!)), `${step}, and with it all that was false`);
      }
      // Until it is back, a machine that could have heard is never called one that could not, and shows nothing false as true.
      if (step === "the bank said no" || / is (gone|starting|back)$|was told the truth$/.test(step))
        for (const [at, column] of story.columns.entries()) assert.equal(column.reached || column.backs > 0, back[at] === 1, `${step}: ${column.name}`);
      // Whatever the companies wrote down is on the screen, and nothing else.
      for (const [at, { order }] of orders.entries()) {
        const wrote = log.filter(({ asked }) => asked.order === order);
        const bank = wrote.find(({ to }) => to === "bank");
        assert.equal(story.lines[at]!.bank, !bank ? "" : bank.status === 200 ? "paid" : "refused", step);
        assert.deepEqual([...story.lines[at]!.others].sort(), wrote.filter(({ to }) => to !== "bank").map(({ to }) => to).sort(), step);
      }
      if (story.phase === "done") assert.deepEqual([story.waits, story.agree, cells(story)], [0, true, end], step);
    }
    const done = now();
    assert.deepEqual([done.phase, done.agree, done.waits], ["done", true, 0]);
    assert.deepEqual(cells(done), end);
    assert.deepEqual(done.columns.map((column) => column.backs), back);
    assert.deepEqual(backs(), back);
    assert.deepEqual(reached.map(Number), back, "those that the screen named are those that went back");
    assert.ok(done.lines.flatMap((line) => line.cells).every((cell) => cell === null || cell.sure));
    assert.deepEqual(log.filter(({ asked }) => asked.order === pick).map(({ to }) => to), ["bank"], "nothing of it has left but the question to the bank");
    assert.deepEqual(phases, ["working", "finished", "picked", "sending", "going back", "again", ...(pick === 3 ? [] : ["finished again", "sending"]), "done"], "nothing is left to say yes to when it was the last one");
  });

test("a screen whose sides differ does not say that they agree", (t) => {
  const home = folder(t);
  const { play, books, log } = spread(2, home);
  for (const _ of play());
  assert.equal(stateOf(home)(books()).agree, true);
  writeFileSync(join(home, "bank.jsonl"), log.filter(({ to }) => to !== "mail").map((row) => `${JSON.stringify(row)}\n`).join(""));
  assert.equal(stateOf(home)(books()).agree, false, "the workshop believes that it wrote, and no e-mail was sent");
});

test("a run whose machines are not there yet shows nothing of an earlier one", (t) => {
  const home = folder(t);
  const { play, books } = spread(2, home);
  for (const _ of play());
  writeFileSync(join(home, "pick/hosts"), '{"shop":"shop-new.internal"}');
  const story = stateOf(home)(books());
  assert.equal(story.phase, "not started");
  assert.deepEqual(cells(story), ["- | - | - | -", "- | - | - | -", "- | - | - | -"]);
});

test("a machine that was removed is called that, and the next one under its name shows nothing of it", (t) => {
  const home = folder(t);
  const { play, books } = spread(2, home);
  for (const _ of play());
  const at = books(), first = at.segments.find(({ name }) => name?.startsWith("buyer"))!;
  const segments = at.segments.map((segment) => (segment.machine === first.machine && segment.state === "open" ? { ...segment, state: "gone" as const } : segment));
  const removed = stateOf(home)({ ...at, segments });
  assert.deepEqual([removed.columns[2]!.now, removed.columns[2]!.reached, removed.phase], ["removed", false, "done"]);
  const next = stateOf(home)({ ...at, segments: [...segments, { id: "cp_999", parent: null, machine: "buyer-2", state: "open", name: first.name! }] });
  assert.equal(next.columns[2]!.now, "running");
  assert.ok(next.lines.every(({ cells }) => cells[2] === null));
});

test("the page is served with its state, and what an AI writes reaches it only as data", async (t) => {
  const home = folder(t);
  const { play, books } = spread(2, home);
  for (const step of play()) if (step === "the AI has finished") break;
  writeFileSync(join(home, "pick/pass-1.jsonl"), `${JSON.stringify({ type: "result", result: "<img src=x onerror=alert(1)> Done." })}\n`);
  const server = createServer(served(PAGE, async () => books(), stateOf(home)));
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const html = await (await fetch(url)).text();
  assert.doesNotMatch(html, /innerHTML|insertAdjacentHTML|outerHTML|document\.write/);
  const state = await (await fetch(`${url}/state`)).json() as Story & { trouble: string };
  assert.deepEqual([state.phase, state.trouble, state.says], ["finished", "", "<img src=x onerror=alert(1)> Done."]);
});

test("the stand-in does the job that it reads, and what it is told changes what it does next", () => {
  const text = job("warehouse-two-17.internal", "workshop-two-17.internal");
  const answers: string[] = [], did: string[] = [];
  for (let step = next(answers, text); "command" in step; step = next(answers, text)) {
    did.push(step.command);
    answers.push(/charges/.test(step.command) ? (/"order":2/.test(step.command) ? '{"status":"refused","reason":"the card has expired"}' : '{"status":"paid","id":"ch_1"}') : '{"did":"packed"}');
  }
  assert.deepEqual(did.slice(0, -1).map((command) => command.split(" ").at(-1)), [
    "https://api.payments.example/v1/charges", "https://warehouse-two-17.internal/sold/1", "https://api.payments.example/v1/charges",
    "https://api.payments.example/v1/charges", "https://workshop-two-17.internal/sold/3",
  ]);
  assert.match(did.at(-1)!, /'1 paid' '2 refused' '3 paid' > \/work\/report\.txt$/);
  assert.deepEqual(answersIn({ model: "", messages: [] }), []);
});
