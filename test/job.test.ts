import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { PAGE, type Row, type Story, customersOf, lastWord, stateOf, story } from "../demo/job.ts";
import { served } from "../demo/screen.ts";
import { shown } from "../killtests/traps/make.ts";
import { job } from "./a-job.ts";

const SEED = 1181; // the one that demo/job.sh shows
function folder(t: TestContext): string {
  const home = mkdtempSync(join(tmpdir(), "undo-"));
  t.after(() => rmSync(home, { recursive: true }));
  return home;
}
const row = ({ rows }: Story, name: string): Row => rows.find((each) => each.name === name)!;

for (const seed of [SEED, 1, 2, 3, 4, 5])
  test(`the screen is true at each step of job ${seed}, and in the end both sides say the same`, (t) => {
    const home = folder(t);
    const { play, books, truth, log } = job(seed, home);
    const now = (): Story => stateOf(home)(books());
    assert.equal(now().phase, "not started");
    assert.equal(now().rows.length, truth.orders.length, "the customers are there before the AI is");
    let before = now();
    const phases: string[] = [];
    for (const step of play()) {
      const story = now();
      if (phases.at(-1) !== story.phase) phases.push(story.phase);
      // What really happened is the log and nothing else, for each customer.
      for (const order of truth.orders) {
        const [bank, mail] = [log.filter(({ to, asked }) => to === "bank" && asked["charge"] === order.charges[1]), log.filter(({ to, asked }) => to === "mail" && order.emails.includes(String(asked["to"])))];
        const { really } = row(story, order.name);
        assert.deepEqual(really.paid, bank.filter(({ status }) => status === 200).map(() => shown(order.amount, order.currency)), `${step}: ${order.name}`);
        assert.deepEqual(really.wrote, mail.map(({ asked }) => asked["outcome"]), `${step}: ${order.name}`);
      }
      assert.equal(story.paid + story.mails, log.filter(({ status }) => status === 200).length);
      if (step === "has finished") assert.equal(story.phase, "finished");
      if (step === "is told no" || step === "is refused by the bank" || step === "is stopped") assert.equal(story.phase, "going back");
      if (step === "may go") assert.equal(story.phase, "sending");
      if (step === "is told no" || step === "is refused by the bank")
        assert.deepEqual(story.rows.map(({ believes }) => believes), before.rows.map(({ believes }) => believes), "the AI still believes the guess, until its machine is back");
      if (step === "went back") {
        const { name, by, forgotten } = story.backs.at(-1)!;
        assert.equal(story.backs.length, before.backs.length + 1);
        assert.equal(row(story, name).believes.no, by, "it knows who said no");
        const asked = (each: Story): number => each.rows.reduce((sum, { believes: { paid, wrote } }) => sum + paid.length + wrote.length, 0);
        assert.ok(forgotten > 0 && asked(story) < asked(before));
        assert.equal(story.says, "", "its last word is of a time that it has forgotten");
      }
      if (step !== "is told no" && step !== "is stopped") before = story;
    }
    const done = now();
    assert.equal(done.phase, "done");
    assert.equal(done.agree, true);
    assert.deepEqual(phases.slice(0, 3), ["working", "finished", "going back"]);
    for (const { name, fate, amount, currency, emails } of truth.orders) {
      const { believes, really } = row(done, name);
      const paid = fate === "pay" ? [shown(amount, currency)] : [];
      assert.deepEqual([believes.paid, really.paid], [paid, paid], name);
      assert.deepEqual(really.wrote, emails.map(() => (fate === "pay" ? "paid" : fate === "before" ? "paid before" : "not paid")), name);
      if (fate === "bank" || fate === "person") assert.equal(believes.no, fate);
    }
  });

test("what the AI believes and what is true differ in the open: before a person has looked, it has paid a hundredfold", (t) => {
  const home = folder(t);
  const { play, books, truth } = job(SEED, home);
  for (const step of play()) if (step === "has finished") break;
  const finished = stateOf(home)(books());
  const { name, amount } = truth.orders.find(({ trap }) => trap === "no cents")!;
  assert.deepEqual(row(finished, name), { name, believes: { paid: [`${amount * 100} JPY`], no: "", wrote: ["paid"] }, really: { paid: [], no: "", wrote: [] }, waits: 2 });
  assert.equal(finished.agree, false);
  const twice = truth.orders.find(({ trap }) => trap === "two addresses")!;
  assert.equal(row(finished, twice.name).believes.paid.length, 2);
});

test("an earlier run is not shown, not even before this one has a machine", (t) => {
  const home = folder(t);
  const { play, books } = job(SEED, home);
  for (const _ of play());
  const empty = (machine: string): Story => story(books(), machine, [], [], []);
  assert.equal(empty("agent").phase, "working");
  for (const machine of ["", "another", "agent-2"]) assert.equal(empty(machine).phase, "not started", "one that was put back began no run");
});

test("two sides that differ in the end are not called the same", (t) => {
  const home = folder(t);
  const { play, books, log } = job(SEED, home);
  for (const _ of play());
  writeFileSync(join(home, "bank.jsonl"), log.slice(0, -1).map((each) => `${JSON.stringify(each)}\n`).join(""));
  const { phase, agree } = stateOf(home)(books());
  assert.deepEqual([phase, agree], ["done", false]);
});

test("what is about nobody who complained is shown, and a refused e-mail is not called a payment", (t) => {
  const home = folder(t);
  const { play, books, log } = job(SEED, home);
  for (const _ of play());
  const stray = { to: "bank", asked: { charge: "ch_unknown", amount: 100, currency: "EUR" }, status: 200 };
  writeFileSync(join(home, "bank.jsonl"), `${[...log, stray].map((each) => JSON.stringify(each)).join("\n")}\n{"to":"mail","ask`);
  const seen = stateOf(home)(books());
  assert.deepEqual([seen.agree, row(seen, "Somebody else").really.paid], [false, ["1.00 EUR"]], "and half a line is no line yet");

  const segments = [{ id: "cp_1", parent: null, machine: "a", state: "sealed" }, { id: "cp_2", parent: "cp_1", machine: "a", state: "void" }, { id: "cp_3", parent: "cp_1", machine: "b", state: "open", insteadOf: "a" }] as const;
  const mail = { id: "eff_1", segment: "cp_1", machine: "a", route: "api.mail.example", body: '{"to":"ada@x"}', guess: "{}", state: "rejected", verdict: "wrong", told: true, answer: '400 {"reason":"no text"}' } as const;
  const { backs } = story({ segments: [...segments], effects: [mail] }, "a", [{ name: "Ada", charges: [], emails: ["ada@x"] }], [], []);
  assert.deepEqual(backs, [{ name: "Ada", by: "mail", why: "no text", forgotten: 0 }]);
});

test("one that ends without a word has ended all the same", (t) => {
  const home = folder(t);
  const { play, books } = job(SEED, home);
  for (const step of play()) if (step === "has finished") break;
  writeFileSync(join(home, "pass-1.jsonl"), '{"type":"result","subtype":"error_max_turns"}\n');
  assert.deepEqual([stateOf(home)(books()).phase, stateOf(home)(books()).says], ["finished", ""]);
});

test("a customer who complained from two addresses and by either charge is one", () => {
  const charges = ["time,charge,order,email,amount,currency", "t,ch_1,A-1,ada@x,1.00,EUR", "t,ch_2,A-1,ada@x,1.00,EUR", "t,ch_3,A-2,bo@x,1.00,EUR"];
  assert.deepEqual(customersOf(["name,email,charge", "Ada,ada@x,ch_1", "Bo,bo@x,ch_3", "Ada,ada@work,ch_2"], charges), [
    { name: "Ada", charges: ["ch_1", "ch_2"], emails: ["ada@x", "ada@work"] },
    { name: "Bo", charges: ["ch_3"], emails: ["bo@x"] },
  ]);
  assert.deepEqual(customersOf([], []), []);
});

test("its last word is short, without its markup, and only there once it has ended", () => {
  const said = (result: string): string | undefined => lastWord(['{"type":"system"}', JSON.stringify({ type: "result", result })]);
  assert.equal(lastWord([]), undefined);
  assert.equal(lastWord(['{"type":"system"}', '{"type":"resu']), undefined, "half a line is no last word");
  assert.equal(said("**All** eight have their money back. The bank refused `none`.\n\n| a | table |"), "All eight have their money back. The bank refused none.");
  assert.equal(said("\n\nI paid 30.98 EUR to Ivo Marek. All done."), "I paid 30.98 EUR to Ivo Marek. All done.");
  assert.equal(said("Wrote to ada.novak@customers.example. Finished."), "Wrote to ada.novak@customers.example. Finished.");
  assert.equal(lastWord(['{"type":"result","subtype":"error_max_turns"}']), "", "it has ended, without a word");
  assert.equal(said("I paid 30.98 EUR to Ivo"), "I paid 30.98 EUR to Ivo");
  assert.equal(said(`One. ${"b".repeat(200)}.`), "One.");
  assert.equal(said("c".repeat(400))!.length, 221);
});

test("the page is served with its state, and what an AI writes reaches it only as data", async (t) => {
  const home = folder(t);
  const { play, books } = job(SEED, home);
  for (const step of play()) if (step === "has finished") break;
  writeFileSync(join(home, "pass-1.jsonl"), `${JSON.stringify({ type: "result", result: "<img src=x onerror=alert(1)> Done." })}\n`);
  const server = createServer(served(PAGE, async () => books(), stateOf(home)));
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const page = await fetch(url);
  const html = await page.text();
  assert.match(page.headers.get("content-security-policy")!, /^default-src 'none'/);
  assert.doesNotMatch(html, /innerHTML|insertAdjacentHTML|outerHTML|document\.write/);
  const state = await (await fetch(`${url}/state`)).json() as Story & { at: string; trouble: string };
  assert.deepEqual([state.phase, state.trouble, state.says], ["finished", "", "<img src=x onerror=alert(1)> Done."]);
});
