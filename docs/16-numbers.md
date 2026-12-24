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

One of ten rehearsals on our own server failed, on 24 December: the shop waited for an answer, and none came in time. Nothing had left. A guess is
given when its machine is saved, so we held the disk of GitHub's servers back and ran the demo five times in a row at
[each speed](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51559477134), with virtax 0.1.19:

| The disk reads and writes at most | Passed | Slowest save | One run of the demo |
|---|---|---|---|
| as fast as it can | 5 of 5 | 0.7 to 0.8 s | 99 to 106 s |
| 40 MB a second | 5 of 5 | 15.9 to 16.6 s | 210 to 215 s |
| 12 MB a second | 4 of 5 | 5.1 to 13.9 s, and in each run one or two given up after 20 s | 157 to 169 s |

The run that failed stopped at the same line as the one on our own server. By [Google's figures](https://docs.cloud.google.com/compute/docs/disks/performance)
a `pd-standard` disk of 100 GB gets about 12 MB a second, and a `pd-balanced` one 168. **So use `pd-balanced` or faster.**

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
