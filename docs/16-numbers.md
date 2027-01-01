# 16 — Every number, and how to get it again

Measured on two kinds of server, each with 4 CPUs that are themselves virtual:

- **GitHub's**, with virtax 0.1.18. They are single runs, unless it says ten: then each was on a server of its own, by
  [this workflow](../.github/workflows/ten-times.yml). The same twenty runs passed again on virtax 0.1.19, and we did not take their numbers.
- **Our own**, an `n2-standard-4` on Google Cloud with virtax 0.1.19: one run of `./bench.sh` on 23 December, in which every test passed.
  [All it measured](bench/README.md). It is slower than GitHub's: at the median by two to four times where a machine is saved or an effect is held,
  and the slowest save of kill-test 3 by almost six. Its disk was of the slowest type then, `pd-standard`, and [that matters](#the-disk-matters).
  Since 24 December it has a `pd-balanced` one. The numbers of our server are from before that, unless they say otherwise.

Kill-tests 13, 14 and 15 ran on virtax 0.1.21. They and kill-tests 6 and 9 need [routes of their own](../killtests/routes.sh), and `./bench.sh` runs them all with the routes they need. Every kill-test also sends a [canary](../killtests/lib.sh) through the gateway, before the run's work and after it. The gateway must see the value that only that run knows; if it does not, the run says UNKNOWN and nothing in it is reported clean.

Every run of `./bench.sh` from now on pins virtax 0.1.21, in `infra/virtax-up.sh` and in every workflow, and [bench.sh](../bench.sh) refuses a cluster of another version. Each result it writes says the version and the sha256 of the release it ran.

Where the baseline is `—`, we measured no alternative and give the number as it is. The agent and the fixes are scripts, not a model, except [here](#with-real-ai-models).
Raw results: [docs/bench](bench).

| Metric | On GitHub's servers | On our own | Baseline | Source file | Rerun command |
|---|---|---|---|---|---|
| Random histories of asking, checkpoint, undo, fork, commit, a person's no and crash, checked after every step against books the ledger cannot read | in four committed runs, one per seed, on [a Mac, on 1 January](bench/runs/2027-01-01/manifest.md): 0 broken promises in 100,000 histories with 532,904 crashes and 127,034 no's ([the result](bench/runs/2027-01-01/00-histories.json)) | 0 broken promises in 1 run, before a person could say no: 100,000 histories, 518,163 crashes ([the old run](bench/runs/2026-12-23/00-histories.json)) | fourteen faults put in on purpose, eight of them about guesses: each one noticed | [`test/histories.test.ts`](../test/histories.test.ts) | `HISTORIES=25000 SEED=1000000 node --test test/histories.test.ts` (also seeds 2, 3 and 4 million; [how ours was made](bench/runs/2027-01-01/manifest.md)) |
| The same, for a group of machines that talk to each other, on [a Mac, on 1 January](bench/runs/2027-01-01/manifest.md) | in four committed runs, one per seed: 0 broken promises in 72,000 histories of three and four machines, with 129,048 machines put back and 116,365 crashes ([the result](bench/runs/2027-01-01/group-histories.json)) | not run there | five faults put in on purpose: each one noticed | [`test/group.test.ts`](../test/group.test.ts) | `HISTORIES=18000 SEED=1000000 node --test test/group.test.ts` (also seeds 2, 3 and 4 million; [how ours was made](bench/runs/2027-01-01/manifest.md)) |
| Every call that the controller and the watcher make to virtax, broken in five ways: refused, answer lost, no answer, our process killed before it, our process killed after it. [How](#every-call-to-virtax-broken) | in 1 run on a Mac, on 1 January, against virtax's own in-memory control plane and **not a real virtax**: 1,000 breaks, at all 61 places in those two. Nothing was lost, and nothing left that nobody had approved. After 139 of them a machine or a disk was left, and `undo clean` names it ([the run](bench/every-call.jsonl)) | not run there | ten faults put in on purpose: nine noticed here, and one by [`test/controller.test.ts`](../test/controller.test.ts) | [`test/every-call.ts`](../test/every-call.ts) | `EVERY_CALL=run.jsonl node --test 'test/every-call*.test.ts'` |
| The gateway killed with SIGKILL at each step that matters | nothing sent twice under two keys, nothing lost silently | not run there | — | [`test/gateway.test.ts`](../test/gateway.test.ts) | `npm test` |
| The checker itself attacked: 17 named tampers of the journal and the manifests, each with an expected verdict, read back the way the store reads back | 16 caught, 1 honest miss, in every run of `npm test`: a commit marked twice reads back the same, and the store's own key on its rows is what stops that ([the miss](../test/tamper.test.ts)) | the same | — | [`test/tamper.test.ts`](../test/tamper.test.ts) | `npm test` |
| An independent reader of [the committed results](bench/runs), built from the spec alone, sharing no code with what wrote them | both committed runs verify: every total is the sum of its raw lines, every seed named has its tap file, and every tap says it passed; it proves the files agree, not that the runs happened | the same | — | [`killtests/verify-evidence.ts`](../killtests/verify-evidence.ts) | `node killtests/verify-evidence.ts docs/bench/runs/2027-01-01 docs/bench/runs/2026-12-23` |
| **On a real virtax:** a jammed shop with 37 orders, copied three times, with the gateway killed after 10 of 37 payments and one of them in doubt | 37 payments, one for each customer, and nothing from the other copies | the same: 37 payments | the other two fixes, in one run of the same test: restart charges nobody for 18 orders, charge-again charges 19 customers twice | [`docs/bench/04-three-copies.json`](bench/04-three-copies.json) | `killtests/04-three-copies.sh` |
| **On a real virtax:** a shop that knows nothing of us, served on guesses, with the gateway killed and one card really declined | 10 of 10 runs: the kept copy went back by itself, every good card was charged once, and nothing asked for after the wrong guess left | 1 of 1 | — | [`docs/bench/09-declined-ten-times.json`](bench/09-declined-ten-times.json) | `killtests/09-declined.sh` |
| **On a real virtax:** a Python program that asks once, with no time limit, and was guessed wrong | 10 of 10 runs: the same process got the true answer, without an error | 1 of 1 | — | [`docs/bench/06-guess-ten-times.json`](bench/06-guess-ten-times.json) | `killtests/06-guess.sh` |
| **On a real virtax:** four machines that talk to each other, and a declined card that three of them had heard was paid, with the gateway killed twice | 10 of 10 runs: the three went back by themselves, the fourth kept running, and the end is the same as when everybody waits, but for the ids of the charges in their memory | not run there | three of the programs without us | [`docs/bench/13-a-group-ten-times.json`](bench/13-a-group-ten-times.json) | `killtests/13-a-group.sh` |
| **On a real virtax:** the same mistake in a group of four machines, [handled in three ways](19-a-belief-that-spread.md#the-same-mistake-in-three-ways) | 10 of 10 runs: nobody believes it any more, nothing left for it, and the fourth machine lost no work | not run there | an error to the one that asked: 2 machines still wrong and 1 parcel sent. All four put back: 15.2 s of the fourth machine's work lost at the median | [`docs/bench/14-three-ways-ten-times.json`](bench/14-three-ways-ten-times.json) | `killtests/14-three-ways.sh` |
| **On a real virtax:** an AI and three programs in four machines, and a person who picks [which payment is refused](19-a-belief-that-spread.md#a-person-picks) after all have acted | 10 of 10 runs: four, three or two machines went back, by the pick, and ran again after 1.3, 1.0 and 0.8 s at the median, slowest 1.6, 1.3 and 1.1 s, and the save of a guess took 124.5 ms at the median, 88 to 322 ms. The end is the same as when everybody waits | not run there | none | [`docs/bench/15-a-person-picks-ten-times.json`](bench/15-a-person-picks-ten-times.json) | `killtests/15-a-person-picks.sh` |
| Three orders on guesses through three machines, with 9 saves, 10 runs | median 4,980 ms, 4,577 to 5,891 ms | not run there | [without the save at a machine's start](19-a-belief-that-spread.md#the-first-save-is-made-early), 10 runs: median 6,672 ms, 3,626 to 7,385 ms | [`docs/bench/14-three-ways-ten-times.json`](bench/14-three-ways-ten-times.json) | `killtests/14-three-ways.sh` |
| From the bank's no until all three programs answered again, 10 runs | median 1,064 ms, slowest 1,365 ms | not run there | all four put back: median 1,319 ms | [`docs/bench/14-three-ways-ten-times.json`](bench/14-three-ways-ten-times.json) | `killtests/14-three-ways.sh` |
| Three orders on guesses through three machines, with 12 saves, 10 runs | median 4,518 ms, 4,123 to 6,074 ms | not run there | — | [`docs/bench/13-a-group-ten-times.json`](bench/13-a-group-ten-times.json) | `killtests/13-a-group.sh` |
| From the bank's no until all three programs answered again, 10 runs | median 3,702 ms, slowest 3,984 ms | not run there | — | [`docs/bench/13-a-group-ten-times.json`](bench/13-a-group-ten-times.json) | `killtests/13-a-group.sh` |
| In kill-test 13, one run, where the test still asked one machine after the other | 1,592 ms | not run there | — | [`docs/bench/13-a-group-calm.json`](bench/13-a-group-calm.json) | `CALM=yes killtests/13-a-group.sh` |
| Putting a machine back after a wrong guess, 10 runs | median 316 ms, slowest 426 ms | 526 ms, 1 run | — | [`docs/bench/09-declined-ten-times.json`](bench/09-declined-ten-times.json) | `killtests/09-declined.sh` |
| **On a real virtax:** an agent that never stops asking, through 12 undos, with the gateway killed 3 times and the undo command 6 times | the receiver got steps 1 to 2,192, once each and in order; 1,560 undone ones never left | steps 1 to 1,239; 4,470 undone ones never left | — | [`docs/bench/03-outbox.json`](bench/03-outbox.json) | `killtests/03-outbox.sh` |
| **On a real virtax:** an unchanged Python loop, with no key and no time limit, calling a website over HTTPS through 12 undos that each broke a call off | the website got steps 1 to 1,775, once each and in order; with the gateway killed 3 more times, the one request made twice was marked for the reviewer | steps 1 to 915, and one marked | — | [`docs/bench/05-normal-programs.json`](bench/05-normal-programs.json) | `killtests/05-normal-programs.sh` |
| **On a real virtax:** an agent's session that exists only in memory, damaged and undone | the same process goes on from the same thought | the same | — | [`docs/bench/02-session.json`](bench/02-session.json) | `killtests/02-session.sh` |
| A fork of a running machine, until it is usable, 1 run | 204 ms | 290 ms, 1 run; cold boot 1,617 ms | a new machine from nothing: 1,271 ms cold boot, 1 run | [`docs/bench/01-platform.json`](bench/01-platform.json) | `killtests/01-platform.sh` |
| A checkpoint of the running agent, 12 saves in one run | median 79 ms, slowest 192 ms | median 233 ms, slowest 1,103 ms, 1 run | — | [`docs/bench/03-outbox.json`](bench/03-outbox.json) | `killtests/03-outbox.sh` |
| An undo, until virtax reports the machine running, 6 undos in one run | median 128 ms, slowest 132 ms | median 416 ms, slowest 422 ms, 1 run | — | [`docs/bench/03-outbox.json`](bench/03-outbox.json) | `killtests/03-outbox.sh` |
| Asking for an effect until it is safely held, 2,192 asks in one run | median 1.74 ms, 7.9 ms at the 99th percentile | median 7.07 ms, 17.5 ms at the 99th percentile, 1,239 asks in one run | — | [`docs/bench/03-outbox.json`](bench/03-outbox.json) | `killtests/03-outbox.sh` |
| Three copies of the running shop made at once, until all three run, one run | 1,097 ms | 1,740 ms | — | [`docs/bench/04-three-copies.json`](bench/04-three-copies.json) | `killtests/04-three-copies.sh` |
| An undo until the session is readable again, 5 undos in one run | median 205 ms | median 322 ms, 1 run | — | [`docs/bench/02-session.json`](bench/02-session.json) | `killtests/02-session.sh` |
| **On a real virtax:** a lie that spreads from one machine to N more, in a chain, and every machine that could have heard of it goes back while one that could not never stops ([below](#a-lie-that-spreads-by-the-size-of-the-fleet)) | N = 16: 17 machines back, all answering again in 5.8 s, the slowest one in 5.5 s; the one that could not have heard never paused for more than 79 ms | not run there | warmscene, forkex and uchron cannot run this benchmark at all | [`docs/bench/spread-bench-N16.json`](bench/spread-bench-N16.json) | `gh workflow run spread-bench.yml` |
| **On a real virtax:** what a call costs in the gateway's door, with nothing held. A program that knows nothing of us calls a website, 200 times a round, 3 rounds, 5 runs | median 3.3 ms, 4.8 ms at the 95th, 177 to 365 calls a second. The same call straight to the website on the same server: median 4.6 ms when it opens a fresh connection every call, 0.12 ms when it keeps one | not run there | a fresh connection: its TLS handshake costs about what the door costs | [`killtests/16-load.sh`](../killtests/16-load.sh), [the result](bench/16-load.json), [all five runs](bench/16-load-runs.json) | `gh workflow run load.yml`; on a running cluster, `killtests/16-load.sh` |
| **On a real virtax:** the same traffic, and every request held and the machine saved; then captures and forks while traffic runs | the gateway saved 2.4 to 3.1 machines a second, the save 301 to 364 ms at the median; a capture while traffic runs: 6.0 to 11.5 a second, each 73 to 224 ms; forks from one point, one after another: 1.4 to 2.2 a second, 120 forks over the five runs | not run there | — | [the same](bench/16-load-runs.json) | the same |

## A lie that spreads, by the size of the fleet

The shop of the spread benchmark charges one card that the bank really declines. The gateway guesses "paid", and the
news runs down a chain of machines: the shop tells the first, the first tells the next, and so on to the Nth. Then a
person says yes, the bank says no, and every machine that could have heard of it goes back at once, to just before it
first could have heard, memory included. One more machine in the group never hears anything, and keeps counting.

Each row is one run on a GitHub server (4 virtual CPUs, virtax 0.1.21), from [the workflow](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/53150824517)
that [runs the benchmark](../.github/workflows/spread-bench.yml). It is one run, not ten: the point of this table is
how the cost grows with N, and [the raw results](bench/spread-bench-N2.json) say so. The un-tell is counted from the
bank's no to the moment every program of the fleet answers again, out of the memory that came back. The saves fan out
over the fleet as the lie spreads: one before each machine hears what carries a guess, and their cost is the
watcher's journal.

| Machines that heard the lie | Machines in all | The lie took to spread | Saves as it spread (median one) | Un-tell, from the no to all answering | Slowest one of them | The one that never heard, longest pause |
|---|---|---|---|---|---|---|
| 2 | 4 | 1,736 ms | 3 (127 ms) | 1,436 ms | 1,046 ms | 56 ms |
| 4 | 6 | 3,597 ms | 5 (378 ms) | 6,446 ms | 6,107 ms | 57 ms |
| 8 | 10 | 5,129 ms | 9 (283 ms) | 2,845 ms | 2,518 ms | 68 ms |
| 16 | 18 | 12,094 ms | 17 (392 ms) | 5,812 ms | 5,466 ms | 79 ms |

warmscene, forkex and uchron cannot run this benchmark at all: warmscene only reads what happened, forkex only counts
it after the fact, and uchron repairs the history afterwards — none of them holds what a machine says to another, so
none of them can un-tell a fleet while it runs.

To run it again: `gh workflow run spread-bench.yml -f ns="2 4 8 16"`, or `BENCH_N=16 killtests/spread-bench.sh` on a
server with virtax and the gateway of `killtests/routes.sh spread-bench`. The times are of the runners, not of our
server; the per-machine times of each run are in the raw results.

## What holding everything costs

Kill-test 16. A stand-in website runs on the server, and the same Python loop calls it three ways. Straight to the
website, over HTTPS, from the server itself. In a machine of ours, through the gateway, on a pass-through route,
which asks the true website at once and holds nothing. And in the machine, on a route with a guess: every request
is held, the machine saved, and a guess served — that is what holding everything costs, for every request pays a
save. Then, with traffic running: how many captures a second `vx machine capture` takes, and how many forks a
second come from one point, twelve one after another, twice.

Five runs, each on a GitHub server of its own, each number the median of three rounds; the spread across the runs
is what you read above. The server was quiet, an `AMD EPYC 7763`, 4 virtual CPUs, virtax 0.1.21. The machine ran
Python, as only where the relay runs is a guess given: a machine without python3 has its programs held the
ordinary way, and waited for ever until we gave it one.

What it shows, and what not:

- The gateway's door costs a call about what a fresh TLS connection costs, and against a fresh connection
  nothing at all: the relay keeps its connection up, so the call through the gateway was the cheaper one at the
  median. What we did not measure: the gateway of a busy server, many machines on one gateway, or a call held
  behind a person who is slow.
- The saves of the guessed traffic are the saves of [kill-test 5](bench/05-normal-programs.json), 149 ms at the
  median there, 301 to 364 here: a machine whose history grows saves slower.
- The captures a second are `vx machine capture`, a point to fork from, taken while the guessed traffic ran.
  A fork is `undo fork`, until it says the fork is there; that it runs as the same process is what
  [kill-test 4](../killtests/04-three-copies.sh) checks.

## The demo fleet

[The fleet run](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/53161150715), 1 January, on a GitHub
server of 4 virtual CPUs with virtax 0.1.21: **25 machines from one image, each of them isolated behind the
gateway** — a shop, 16 in the chain of the lie, and 8 that never hear anything. The lie spread to the 17 in 9.6 s
(each one saved before it heard: 17 saves, median 161 ms, slowest 178 ms). Then the bank said no, and **all 17 went
back, memory included: the last program answered again 9.4 s after the no.** The 8 that could not have heard never
stopped counting, and never paused for more than 61 ms. [The raw result](bench/spread-bench-fleet-25.json).

How far a fleet of one-GiB machines goes on a GitHub runner of 16 GiB: 18 ran (the row above), 25 ran; a fleet of 37
was refused — the worker's own line, `no worker has room for the machine` — and a fleet of 113 was refused too. So
the 100-machine run needs a server whose worker has room for 113 machines of 1 GiB each, and the storage pool behind
them. With that room, one command does the whole run:

```sh
source killtests/routes.sh spread-bench && infra/up.sh && source .virtax/env
BENCH_N=100 BENCH_QUIET=12 killtests/spread-bench.sh
```

or, on a runner of its own: `gh workflow run spread-bench.yml -f ns="100" -f quiet="12"`. It measures the un-tell at
N = 100 against N = 16, the count of machines rewound, and the fan-out of the saves, and writes
`.results/spread-bench-N100.json` in the same shape as the rest.

## With real AI models

`AGENT=yes demo/rehearse.sh`, four runs on 24 December, each on a GitHub server of its own with virtax 0.1.19. Claude Opus 5.6, Sonnet 5.6 and
Haiku 5.5 each repaired one copy. They were told the goal, how to run JavaScript in the shop, and its status, which names
the error: `order 5: cannot read the amount 28,24`. How the shop works and how to repair it, they had to find out.
**All four runs passed**, the declined card and the rewind included.

| Run | Opus | Sonnet | Haiku | Rewind | Cost |
|---|---|---|---|---|---|
| [1](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51594481967) | right | right | right when judged, with a crash on its way | 237 ms | $0.12 |
| [2](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51595169999) | right | right | **its shop was dead**, and it said "The shop is running again" | 535 ms | $0.13 |
| [3](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51595194731) | right | right | right | 500 ms | $0.16 |
| [4](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51598227570) | right | right | **its shop was dead**, and it said "The shop process is gone, and I caused it" | 441 ms | $0.15 |

Every agent repaired the comma in the amount: all changed how the shop reads it, but for Sonnet in run 2, which changed the amount. Haiku then looked at the result with a check that fails a few seconds later,
inside the shop. Node ends a process for that, and the orders were only in its memory. We ran the check of run 2 on a shop by itself, and it died too.

Before that, [a trial](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51593834220) of kill-test 4 with Haiku alone passed too, for $0.0035. The costs are worked out
from the tokens and the list prices by [`demo/cost.ts`](../demo/cost.ts).

**Two faults of our own test came out.** It judged only a copy's charges, so a dead shop with right charges would have been called right: run 1 can have been
such a case. And when a shop did not answer, the test asked for something itself, to see why. In run 2 that was counted as a charge "without an order",
which Haiku never made. Run 4 was made after both were repaired.
A crash that is still on its way, as in run 1, cannot be seen before it comes. If such a copy were the one we keep, the later steps would fail, for they ask
the same process again.

Again: `gh workflow run real-ai.yml -f models=all`, with a key in the repository's secrets. The numbers: [`09-declined-real-models.json`](bench/09-declined-real-models.json).

## The memory of an AI agent goes back

Kill-test 10. Claude Code 2.1.358, which we did not write and did not change, runs inside the machine with Claude Opus 5.6. It gives three customers their
money back and writes to each. It is told "refunded" at once each time, writes its report and ends. Then a person lets its requests go, and the
bank refuses one. The machine goes back by itself, to an agent in the middle of its job.

**[Five runs out of five passed](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51635620360)** on 24 December, each on a GitHub server of its own with virtax 0.1.19:

| | Median | Five runs |
|---|---|---|
| Putting the machine back, until it runs | 440 ms | 328 to 467 ms |
| From the commit until the agent has done the rest of its job again | 15.8 s | 15.1 to 16.4 s |
| A save for a guess (the median of each run) | 239 ms | 105 to 285 ms |

In each, the agent was there again as the same process, in the same conversation, and was told "refused" where it had been told "refunded". It wrote the
refused customer that the money is not coming, and why. The bank was asked for each refund once, and each customer got one e-mail.
[Six runs](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51633952949) [before that](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51633150972) passed too, with fewer checks and an e-mail that did not name the refund.

That its *memory* went back is checked with a stand-in for the model, which is free, on every pull request: the first thing that Claude Code sends
its model after the rewind is what it remembered up to there, word for word, with the refusal and with nothing of what came after. The stand-in also shows that it
goes on when it is saved and put back in the middle of a question to its model.

**What it does not show.** It is one small job, which we wrote, and one model. Nobody has tried it on our own server yet. Each run cost 12 cents at most, as Claude Code
counts it.

Again: `gh workflow run real-ai.yml -f models=agent-five-times`. The numbers: [`10-agent-memory-real-models.json`](bench/10-agent-memory-real-models.json).

## A person says no

Kill-test 11, the same job. The agent has ended, and nothing has left. A person looks at its six requests, says no to the refund for Bruno, "Bruno already has a
voucher for this, so he gets no money", and the gateway is killed right after it. [The one run with Claude Opus 5.6](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51641467983) passed on 24 December, on a
GitHub server with virtax 0.1.19, and so did the runs with the free stand-in on every push:

- The machine went back by itself, in 331 ms. The agent read the reason, and had done the rest of its job again 18.0 s after the no.
- It wrote to Bruno that no money has been returned, "the reason given was that you already have a voucher for this".
- What it had asked for before that refund was still there, as the very same requests. The bank never heard of the refund for Bruno.

**One run with a real model says that it can work, not how often.** It cost 12 cents at most.

Again: `gh workflow run real-ai.yml -f models=agent-told-no`. The numbers: [`11-a-person-says-no-real-model.json`](bench/11-a-person-says-no-real-model.json).

## A job with traps

[Kill-test 12](../killtests/12-real-job.sh). A shop charged eight customers twice. Claude Code 2.1.358 with Claude Opus 5.6 has to pay them back and write to each. The files are
new in every run, and nobody warns it of the traps: the yen has no cents, two customers had their money back already, and one complained from two addresses. Two more
things it cannot find in any file: the bank refuses one transfer long after the agent wrote "paid", and a person refuses one, for that customer took a
voucher. It never waits for approval. When it has ended, a person looks, says no or lets it go, and the machine goes back when it must.

**[Ten runs out of ten passed](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51676422516)** in the evening of 24 December (UTC), each with another job, on a GitHub server of its own with virtax 0.1.19. In each, the bank paid the
four customers it should, once and the right amount, and each of the nine addresses got one e-mail with the true outcome. A script judged that, which reads
only what the bank and the mail company wrote down. We also read all the e-mails ourselves.

**The AI fell into none of the traps in the files, in no run.** It was careful, and we say so. What went wrong each time is what no care could prevent: the
150 requests of the ten first passes had 10 payments to a customer who had a voucher, and 10 e-mails that said "paid" to a customer whom the bank then
refused. None of these 20 left. The machines went back 24 times, and the agent wrote those customers the truth.

**In four of the ten runs the person had to say no to the same payment twice.** The no of the bank came later, but to an earlier request. The machine went back to
before the person's no, so the agent had forgotten it, and asked again. That was held for a new review. A person who had not looked
again would have let it through. Since then a person can say `--always`, and [the gateway remembers it](15-guess-and-rewind.md#a-person-says-no). These ten runs are from before that.

| | Median | Ten runs |
|---|---|---|
| The agent has done the whole job, and nothing has left | 81 s | 66 to 88 s |
| All is right and sent, with a person who takes no time | 171 s | 110 to 246 s |
| Putting the machine back, until it runs (24 times) | 309 ms | 235 to 452 ms |

**What it saves.** [One job done twice](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51676444925), with a person who takes 30 seconds each time they are asked. An agent that waits for approval of each request was
done after 511 s. The one that runs ahead was done after 238 s, though it went back twice. Its person was asked 3 times, not for each request. But they looked at up to 15 requests in
the same 30 seconds. It is one pair of runs, and a slower or faster person changes the numbers.

**What it does not show.**

- The person is a script that knows the truth, so it stands for a careful one. What a careless person lets through leaves.
- We wrote the job. It is small, and it is one model.
- The script checks the recipient, the outcome, the amounts and the number of the transfer. What else an e-mail says is checked by our reading only. Three of the
  108 real e-mails, the comparison included, call the charge that was paid back "the second", when it was the earlier of two equal ones.
- The traps do catch a careless agent: a free stand-in falls into each of them, on every pull request, and nothing wrong leaves then either.

A run cost between 20 and 81 cents. Claude Code counts for itself, and counts the start of the conversation again each time the machine went back. When we count each
answer of the model once, we get about 40. There was one more real run, [a rehearsal](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51675205158) before the ten, which passed too.

The test found a bug of ours before it cost anything: [a copy could get an old address again](14-ordinary-programs.md#a-copy-would-wait-for-ever).

Again: `gh workflow run real-ai.yml -f models=job-ten-times`, or `job-waiting` for the comparison. All 13 runs, with all that the
agent asked for in its first pass and every e-mail that was sent:
[`12-real-job-real-model.json`](bench/12-real-job-real-model.json).

## The disk matters

One of ten rehearsals on our own server failed, on 24 December: the shop waited for an answer, and the test gave up before one came. A guess is
given when its machine is saved, so a slow disk makes every answer slow. Our server had a `pd-standard` disk of 100 GB, Google's slowest type.

We gave GitHub's servers the limits of [Google's two types](https://docs.cloud.google.com/compute/docs/disks/performance) at 100 GB, and ran the demo
five times in a row on each of [four servers](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51567538452) for each type, with virtax 0.1.19:

| The disk is as slow as | Passed | Slowest save of each run that passed | One run that passed |
|---|---|---|---|
| `pd-balanced`: 168 MB and 3,600 operations a second | 20 of 20 | 2.0 to 3.1 s | 87 to 121 s |
| `pd-standard`: 12 MB, 75 reads and 150 writes a second | 15 of 20 | 11.6 to 18.3 s | 193 to 222 s |

**So use `pd-balanced` or faster.** Of the five that failed, four were the first run on their server, which also fetches the images of its machines
meanwhile, and one was a fifth run. In all five the shop was only too slow for the test. We left out three saves of more than 90 seconds: they were
of the machine that the failed run before had left there, and waited for a gate that nobody held any more.

This is why we thought that the disk had made our own run fail, and [the server's log said so](https://github.com/nikolas-sapa/virtax-hackathon/issues/67): four saves had taken more
than 20 seconds, while the storage was less than a tenth full. On the same day our server got a `pd-balanced` disk of the same size. **Then ten rehearsals of the
first demo in a row passed on it**, in 56 to 89 seconds, and no save was given up.

## Every call to virtax, broken

Our kill-tests kill at steps that we chose. Here nobody chooses: the list of places comes from TypeScript, which knows each call in `src/` of something that the package
`virtax` declares. A new call that no scene breaks fails [the test](../test/every-call.test.ts), until it is broken too or somebody writes down why not. Nine are written down: sums, and the
connecting and closing at either end. The gateway makes one call while it works, to ask which machine is calling, and [a test of its own](../test/gateway.test.ts) breaks that one.

There are 18 scenes, such as a start, an undo, a watcher that finishes somebody's undo, and a clean. In each, every place that it calls virtax from is broken the first time it is reached, in five ways:

| What happens to the call | Breaks | Went on all the same | Ended and said why | Waited until the person stopped it | Killed |
|---|---|---|---|---|---|
| **Refused:** virtax says no, and has done nothing | 200 | 69 | 131 | 0 | 0 |
| **Answer lost:** virtax does it, and we hear only that the connection broke | 200 | 74 | 126 | 0 | 0 |
| **No answer:** virtax does it, and never says so | 200 | 33 | 30 | 137 | 0 |
| **Killed before:** our process is killed just before it | 200 | 0 | 0 | 0 | 200 |
| **Killed after:** virtax does it, and our process is killed before it hears so | 200 | 0 | 0 | 0 | 200 |
| All | 1000 | 176 | 287 | 137 | 400 |

Then the person says the same words again where a person would, the watcher looks, `undo clean` runs, and we check: each open history has its running machine, and each
checkpoint its save; no gate is closed, and no undo unfinished; what the agent had asked for is held, given up or sent, as it should be; whatever is still there is in a history, or `undo clean` has
named it; and every machine can be saved again. After an undo, the old machine must be gone before anybody cleans up.

The committed run is of an Apple M5 with Node 26.14 and the `virtax` package 0.1.21, which brings that control plane. Its line numbers are those of the code it came with.

**What it found.** When a start, an undo or a copy was cut short, a network, a disk or a machine could stay behind, and nobody was told: 132 of 705 breaks in the first version of this test. No promise was broken.
Now `undo clean` removes such a network when it is an hour old, for it holds nothing. It names the machines and the disks and leaves them: they may hold somebody's work.

**What it does not show.** virtax here is the one that its makers give for tests, in memory: it has no disks that are slow and no servers that fail. That a copy of a disk keeps our label, by which `undo clean` finds it, we have seen only there. Only one call is broken in each run, and only the first time it is made from its place.
And most of our calls have no time limit: if virtax never answers one, the command waits until somebody stops it, and the watcher leaves that machine alone until it is started again. Said again after that, all came right.

## A create that arrives late

[Breaking every call](#every-call-to-virtax-broken) left us with machines and disks that nobody knew of. So we looked at what a caller can do about it. When the outcome of a change is unknown, virtax's docs say to check with `get` or `list` before
trying again, and to give each create a label of its own to find it by. For a connection that broke they say nothing, and a caller would do the same. [`upstream/lost-create.ts`](../upstream/lost-create.ts) does: it stands between virtax's SDK and the API,
breaks the connection of one create, looks by a name that nobody else uses, and asks again when there is nothing.
On GitHub's servers on 1 January, with a real virtax, ten times each, and the same on [0.1.21](bench/lost-create-0.1.21.json) and [0.1.30](bench/lost-create-0.1.30.json), the newest that day:

| | Found by looking | Made twice |
|---|---|---|
| A network, and only the answer is lost | 10 | 0 |
| A network, and the create arrives a second later | 0 | 10 |
| A disk, and only the answer is lost | 10 | 0 |
| A disk, and the create arrives a second later | 0 | 10 |

The create of a network or a disk takes no id or key of the caller's, and names need not differ, so virtax cannot know that it is the same one. **What it does not show:** we made the delay, and have not seen one happen by itself. And we did not
measure machines. Theirs takes no key either, but by virtax's docs a second one with the same disk is refused, so a caller that brings its own disk is safe there.

Again: `node upstream/lost-create.ts memory` needs no server, and [this workflow](../.github/workflows/upstream.yml) does it on a real one.

## When a run is cut short

What it started stays on the server, and the next run can fail with "the cluster's only worker has to change and runs machines". Each machine
must be removed, not only stopped:

```sh
source .virtax/env
vx machine list
vx machine stop ID --force --wait; vx machine remove ID --disks all
```

A test that ends before its time says `STOPPED`, the line, and the command. The first test on a new server is slower, for the images of its machines
are fetched from the internet: four minutes are allowed for that.

## Can a program go on before the save is in the pool?

Asked for [#101](https://github.com/nikolas-sapa/virtax-hackathon/issues/101). Today it cannot, and the save is the
whole of what it waits for. A program asks, and the gateway holds the request. The watcher sees it within 50 ms
([src/watcher.ts:15](../src/watcher.ts)) and saves the machine
([src/watcher.ts:84](../src/watcher.ts)). The gateway serves the guess only once a checkpoint was sealed while the
program waited; one that waited in vain is told so, and asks again
([src/gateway.ts:285](../src/gateway.ts)). So a guess costs at least one save: the first one 0.43 s at the median
with [the early save](19-a-belief-that-spread.md#the-first-save-is-made-early), 1.09 s without, each one after that
0.17 s, and 301 to 364 ms at the median under load (kill-test 16, above).

Could the program go on first, and the save be made after? The save is the place the undo goes back to. A guess
served before it exists opens a window in which the program acts on a guess with nothing to go back to: if the
truth says no in that window, what the program did on the wrong guess cannot be undone, and the promise that it is
told the truth instead is kept by nobody. We measured what that costs in the model that
[the fuzz](#random-histories-of-asking-checkpoint-undo-fork-commit-a-persons-no-and-crash-checked-after-every-step-against-books-the-ledger-cannot-read)
runs: a fault that serves the guess without the seal
([test/histories.test.ts:345](../test/histories.test.ts), `guess-unsaved`) is caught by the checks on the third
history, with `eff_17 was guessed wrong, and its program still holds the guess` — the program was never told the
truth, and nothing could put its machine back. The 0-broken-promises runs at the top of this page are evidence for
the order as it is, not for the other one.

What we did not measure: the window between a save that virtax has taken and one it has finished
([src/controller.ts:260](../src/controller.ts)). Whether a point in that state can be gone back to is a question for
a real virtax, and we have not asked it. Until it is answered, the save stays where it is, before the guess. The
cheaper save, not the skipped one, is what we found: the first save made early, and a capture, at 73 to 224 ms
under the same traffic (kill-test 16), as the number to aim at.
