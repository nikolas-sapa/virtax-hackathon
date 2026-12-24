# 16 — Every number, and how to get it again

Measured on two kinds of server, each with 4 CPUs that are themselves virtual:

- **GitHub's**, with virtax 0.1.18. They are single runs, unless it says ten: then each was on a server of its own, by
  [this workflow](../.github/workflows/ten-times.yml). The same twenty runs passed again on virtax 0.1.19, and we did not take their numbers.
- **Our own**, an `n2-standard-4` on Google Cloud with virtax 0.1.19: one run of `./bench.sh` on 23 December, in which every test passed.
  [All it measured](bench/README.md). It is slower than GitHub's: at the median by two to four times where a machine is saved or an effect is held,
  and the slowest save of kill-test 3 by almost six. Its disk is of the slowest type, `pd-standard`, and [that matters](#the-disk-matters).

Kill-tests 6 and 9 need [routes of their own](../killtests/routes.sh), and `./bench.sh` runs them all with the routes they need.

Where the baseline is `—`, we measured no alternative and give the number as it is. The agent and the fixes are scripts, not a model.
Raw results: [docs/bench](bench).

| Metric | On GitHub's servers | On our own | Baseline | Source file | Rerun command |
|---|---|---|---|---|---|
| Random histories of asking, checkpoint, undo, fork, commit and crash, checked after every step against books the ledger cannot read | 0 broken promises in 100,000 histories with 518,163 crashes | the same | twelve faults put in on purpose, six of them about guesses: each one noticed | [`test/histories.test.ts`](../test/histories.test.ts) | `HISTORIES=25000 SEED=1000000 npm test` (also seeds 2, 3 and 4 million) |
| The gateway killed with SIGKILL at each step that matters | nothing sent twice under two keys, nothing lost silently | not run there | — | [`test/gateway.test.ts`](../test/gateway.test.ts) | `npm test` |
| **On a real virtax:** a jammed shop with 37 orders, copied three times, with the gateway killed after 10 of 37 payments and one of them in doubt | 37 payments, one for each customer, and nothing from the other copies | the same: 37 payments | the other two fixes, in one run of the same test: restart charges nobody for 18 orders, charge-again charges 19 customers twice | [`docs/bench/04-three-copies.json`](bench/04-three-copies.json) | `killtests/04-three-copies.sh` |
| **On a real virtax:** a shop that knows nothing of us, served on guesses, with the gateway killed and one card really declined | 10 of 10 runs: the kept copy went back by itself, every good card was charged once, and nothing asked for after the wrong guess left | 1 of 1 | — | [`docs/bench/09-declined-ten-times.json`](bench/09-declined-ten-times.json) | `killtests/09-declined.sh` |
| **On a real virtax:** a Python program that asks once, with no time limit, and was guessed wrong | 10 of 10 runs: the same process got the true answer, without an error | 1 of 1 | — | [`docs/bench/06-guess-ten-times.json`](bench/06-guess-ten-times.json) | `killtests/06-guess.sh` |
| Putting a machine back after a wrong guess, 10 runs | median 316 ms, slowest 426 ms | 526 ms, 1 run | — | [`docs/bench/09-declined-ten-times.json`](bench/09-declined-ten-times.json) | `killtests/09-declined.sh` |
| **On a real virtax:** an agent that never stops asking, through 12 undos, with the gateway killed 3 times and the undo command 6 times | the receiver got steps 1 to 2,192, once each and in order; 1,560 undone ones never left | steps 1 to 1,239; 4,470 undone ones never left | — | [`docs/bench/03-outbox.json`](bench/03-outbox.json) | `killtests/03-outbox.sh` |
| **On a real virtax:** an unchanged Python loop, with no key and no time limit, calling a website over HTTPS through 12 undos that each broke a call off | the website got steps 1 to 1,775, once each and in order; with the gateway killed 3 more times, the one request made twice was marked for the reviewer | steps 1 to 915, and one marked | — | [`docs/bench/05-normal-programs.json`](bench/05-normal-programs.json) | `killtests/05-normal-programs.sh` |
| **On a real virtax:** an agent's session that exists only in memory, damaged and undone | the same process goes on from the same thought | the same | — | [`docs/bench/02-session.json`](bench/02-session.json) | `killtests/02-session.sh` |
| A fork of a running machine, until it is usable | 204 ms | 290 ms; cold boot 1,617 ms | a new machine from nothing: 1,271 ms cold boot | [`docs/bench/01-platform.json`](bench/01-platform.json) | `killtests/01-platform.sh` |
| A checkpoint of the running agent, 12 runs | median 79 ms, slowest 192 ms | median 233 ms, slowest 1,103 ms | — | [`docs/bench/03-outbox.json`](bench/03-outbox.json) | `killtests/03-outbox.sh` |
| An undo, until virtax reports the machine running, 6 runs | median 128 ms, slowest 132 ms | median 416 ms, slowest 422 ms | — | [`docs/bench/03-outbox.json`](bench/03-outbox.json) | `killtests/03-outbox.sh` |
| Asking for an effect until it is safely held, 2,192 runs | median 1.74 ms, 7.9 ms at the 99th percentile | median 7.07 ms, 17.5 ms at the 99th percentile, 1,239 runs | — | [`docs/bench/03-outbox.json`](bench/03-outbox.json) | `killtests/03-outbox.sh` |
| Three copies of the running shop made at once, until all three run, one run | 1,097 ms | 1,740 ms | — | [`docs/bench/04-three-copies.json`](bench/04-three-copies.json) | `killtests/04-three-copies.sh` |
| An undo until the session is readable again, 5 runs | median 205 ms | median 322 ms | — | [`docs/bench/02-session.json`](bench/02-session.json) | `killtests/02-session.sh` |

## The disk matters

One of ten rehearsals on our own server failed, on 24 December: the shop waited for an answer, and the test gave up before one came. A guess is
given when its machine is saved, so a slow disk makes every answer slow. Our server has a `pd-standard` disk of 100 GB, Google's slowest type.

We gave GitHub's servers the limits of [Google's two types](https://docs.cloud.google.com/compute/docs/disks/performance) at 100 GB, and ran the demo
five times in a row on each of [four servers](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51567538452) for each type, with virtax 0.1.19:

| The disk is as slow as | Passed | Slowest save of each run that passed | One run that passed |
|---|---|---|---|
| `pd-balanced`: 168 MB and 3,600 operations a second | 20 of 20 | 2.0 to 3.1 s | 87 to 121 s |
| `pd-standard`: 12 MB, 75 reads and 150 writes a second | 15 of 20 | 11.6 to 18.3 s | 193 to 222 s |

**So use `pd-balanced` or faster.** Of the five that failed, four were the first run on their server, which also fetches the images of its machines
meanwhile, and one was a fifth run. In all five the shop was only too slow for the test. We left out three saves of more than 90 seconds: they were
of the machine that the failed run before had left there, and waited for a gate that nobody held any more.

This is why we think that the disk made our own run fail. We have not seen the server's log of it.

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
