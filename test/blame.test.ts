// What `undo blame` says, out of the journal alone: no gateway, no machine, only what was written down.
import assert from "node:assert/strict";
import { test } from "node:test";
import { blame, blameAccount } from "../src/blame.ts";

// A shop asked for a payment, was told it was paid, and told the warehouse; the warehouse packed a parcel,
// and a bookkeeper heard of that. The bank had said no. Every one of them stands on the payment.
const spread = {
  segments: [
    { id: "seg_1", parent: null, machine: "shop", state: "sealed" as const, name: "shop.internal" },
    { id: "seg_2", parent: "seg_1", machine: "warehouse", state: "open" as const },
    { id: "seg_3", parent: "seg_2", machine: "bookkeeper", state: "open" as const },
  ],
  effects: [
    { id: "eff_1", segment: "seg_1", machine: "shop", route: "POST api.payments.example/v1/charges", body: '{"cents":2400}', state: "sent" as const, verdict: "right" as const },
    { id: "eff_2", segment: "seg_2", machine: "warehouse", route: "POST shipping.example/v1/parcels", body: '{"order":7}', state: "discarded" as const },
    { id: "eff_3", segment: "seg_3", machine: "bookkeeper", route: "POST books.example/v1/entries", body: '{"entry":1}', state: "held" as const },
  ],
  messages: [
    { id: "msg_1", segment: "seg_1", to: "seg_2" },
    { id: "msg_2", segment: "seg_2", to: "seg_3" },
  ],
};

test("blame names the request, and every machine that stands on it", () => {
  const told = blame(spread, "eff_1");
  assert.equal(told.effect.id, "eff_1");
  assert.deepEqual(told.believed.map(({ machine }) => machine), ["shop", "warehouse", "bookkeeper"]);
  const said = blameAccount(told);
  assert.match(said, /eff_1/);
  assert.match(said, /warehouse/);
  assert.match(said, /bookkeeper/);
});

test("blame refuses an effect that is not in the journal, in one line", () => {
  assert.throws(() => blame(spread, "eff_9"), /there is no effect eff_9/);
});

test("blame of a request on a line of its own names nobody else", () => {
  const alone = {
    segments: [{ id: "seg_1", parent: null, machine: "shop", state: "open" as const }],
    effects: [{ id: "eff_1", segment: "seg_1", machine: "shop", route: "/pay", body: "{}", state: "held" as const }],
    messages: [],
  };
  const told = blame(alone, "eff_1");
  assert.deepEqual(told.believed.map(({ machine }) => machine), ["shop"]);
  assert.doesNotMatch(blameAccount(told), /warehouse/);
});
