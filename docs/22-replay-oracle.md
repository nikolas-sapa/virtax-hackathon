# 22 — The replay oracle

For a recorded run, judge a twin against the run itself. From the checkpoint just before a suspected request, fork
a twin — another machine on a branch of its own, described by the journal alone. Replay the suspected request in the
twin. Then ask: did the twin diverge the way the ledger says it must? The idea is in
[#127](https://github.com/nikolas-sapa/virtax-hackathon/issues/127), and the test that carries it is
[`test/replay.test.ts`](../test/replay.test.ts).

This is a new document, not a section of [doc 19](19-a-belief-that-spread.md), because it is not one of the rules of
a belief that spreads. It is an instrument for judging one: doc 19 says what must happen when a request was a
mistake; this oracle checks that story against a twin that lived it.

## What it does

The recorded run is one payment, asked by a machine and held. The twin is forked from the checkpoint just before
it — `undo fork` on a real virtax; in the test, a branch of the ledger. Three judgements, all read out of the
journal, out of nothing the test kept on the side:

1. **The twin that never hears the request ends clean.** Whatever is decided about the source, nothing of the
   request stands on the twin's line: no effect, no going back. A fork from before a request does not inherit it.
2. **The twin that replays it carries the very effect the ledger recorded** — same key, same route, same body, held
   as the recorded one was — **and a person's no sends it back**: its history is void from the checkpoint it was
   forked from, the replay is given up, and nothing of it had left.
3. **The source, told the same no, ends the same way.** The twin predicts the source: replaying the request in the
   twin reproduces what the ledger recorded, and the same no lands the same way on both.

The third is the oracle's teeth. The journal is written by the same gateway that judged the run, so a story that
only the journal tells could be a story the gateway made up. A twin cannot echo the journal: it is forked from a
checkpoint and hears only the request that is replayed into it. What it does next comes from the rules, not from
the record. If the ledger's story of the request were wrong — a rewind to the wrong moment, a no that takes back
something that had already left — the twin would not match the source, and the test would say so.

## What it cannot prove

**A twin proves the ledger's story of one request, not the world's.** The limits, plainly:

- **It cannot say whether the request was right.** That is a person's judgement, and stays one. The oracle says
  what happens after it, whichever way it goes.
- **It cannot see what already left.** A request that left before the no is not taken back by any undo, and the
  twin, which never sent it, cannot show what the world does with the one that did.
- **It shares its judge with the accused.** The twin runs on the same gateway and is read from the same journal. A
  fault in how the gateway writes things down is invisible to both, and a fault in how it replays would fool both
  the same way. The test's receiver — the world's own book — sees what arrived, and the test checks that nothing
  did; but the deeper audit is the tamper suite ([#126](https://github.com/nikolas-sapa/virtax-hackathon/issues/126)),
  which attacks the journal on the disk itself.
- **The twin in the test is a branch of the ledger, not a running machine.** What a fork of a running machine
  inherits — what it had drawn into its memory, what its disk carries — is [kill-test 18](../killtests/18-fork-honesty.sh)'s
  question, measured there, and not asked again here.

## What is not done yet

The oracle here runs the gateway process with a real disk and a real receiver, but no kill-test runs it on a real
virtax yet: a fork of a running machine mid-hold, the replay, the divergence and the undo, in the
[kill-test 13](../killtests/13-a-group.sh) manner. The unit test and this document are what stands tonight; the
kill-test is the next step, and until it exists this oracle is proven against the gateway, not against virtax.
The wider form of the idea — an unpatched twin with no gateway and no hold at all, and the replay subset of the
100,000 random histories judged against it — stays open in [#127](https://github.com/nikolas-sapa/virtax-hackathon/issues/127).
