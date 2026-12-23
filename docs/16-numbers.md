# 16 — Every number, and how to get it again

All of these were measured on our own runs, on GitHub runners with 4 CPUs, themselves virtual machines, with virtax 0.1.18. They are single
runs, unless it says ten: then each was on a server of its own, by [this workflow](../.github/workflows/ten-times.yml). Kill-tests 6 and 9
need [routes of their own](../killtests/routes.sh), and `./bench.sh` runs them all with the routes they need. We have since moved to virtax 0.1.19, where
every test passes; the numbers below are still those of 0.1.18.

Where the baseline is `—`, we measured no alternative and give the number as it is. The agent and the fixes are scripts, not a model.
Raw results: [docs/bench](bench).

| Metric | Measured | Baseline | Source file | Rerun command |
|---|---|---|---|---|
| Random histories of asking, checkpoint, undo, fork, commit and crash, checked after every step against books the ledger cannot read | 0 broken promises in 100,000 histories with 518,163 crashes | twelve faults put in on purpose, six of them about guesses: each one noticed | [`test/histories.test.ts`](../test/histories.test.ts) | `HISTORIES=25000 SEED=1000000 npm test` (also seeds 2, 3 and 4 million) |
| The gateway killed with SIGKILL at each step that matters | nothing sent twice under two keys, nothing lost silently | — | [`test/gateway.test.ts`](../test/gateway.test.ts) | `npm test` |
| **On a real virtax:** a jammed shop with 37 orders, copied three times, with the gateway killed after 10 of 37 payments and one of them in doubt | 37 payments, one for each customer, and nothing from the other copies | the other two fixes, in one run of the same test: restart charges nobody for 18 orders, charge-again charges 19 customers twice | [`docs/bench/04-three-copies.json`](bench/04-three-copies.json) | `killtests/04-three-copies.sh` |
| **On a real virtax:** a shop that knows nothing of us, served on guesses, with the gateway killed and one card really declined | 10 of 10 runs: the kept copy went back by itself, every good card was charged once, and nothing asked for after the wrong guess left | — | [`docs/bench/09-declined-ten-times.json`](bench/09-declined-ten-times.json) | `killtests/09-declined.sh` |
| **On a real virtax:** a Python program that asks once, with no time limit, and was guessed wrong | 10 of 10 runs: the same process got the true answer, without an error | — | [`docs/bench/06-guess-ten-times.json`](bench/06-guess-ten-times.json) | `killtests/06-guess.sh` |
| Putting a machine back after a wrong guess, 10 runs | median 316 ms, slowest 426 ms | — | [`docs/bench/09-declined-ten-times.json`](bench/09-declined-ten-times.json) | `killtests/09-declined.sh` |
| **On a real virtax:** an agent that never stops asking, through 12 undos, with the gateway killed 3 times and the undo command 6 times | the receiver got steps 1 to 2,192, once each and in order; 1,560 undone ones never left | — | [`docs/bench/03-outbox.json`](bench/03-outbox.json) | `killtests/03-outbox.sh` |
| **On a real virtax:** an unchanged Python loop, with no key and no time limit, calling a website over HTTPS through 12 undos that each broke a call off | the website got steps 1 to 1,775, once each and in order; with the gateway killed 3 more times, the one request made twice was marked for the reviewer | — | [`docs/bench/05-normal-programs.json`](bench/05-normal-programs.json) | `killtests/05-normal-programs.sh` |
| **On a real virtax:** an agent's session that exists only in memory, damaged and undone | the same process goes on from the same thought | — | [`docs/bench/02-session.json`](bench/02-session.json) | `killtests/02-session.sh` |
| A fork of a running machine, until it is usable | 204 ms | a new machine from nothing: 1,271 ms cold boot | [`docs/bench/01-platform.json`](bench/01-platform.json) | `killtests/01-platform.sh` |
| A checkpoint of the running agent, 12 runs | median 79 ms, slowest 192 ms | — | [`docs/bench/03-outbox.json`](bench/03-outbox.json) | `killtests/03-outbox.sh` |
| An undo, until virtax reports the machine running, 6 runs | median 128 ms, slowest 132 ms | — | [`docs/bench/03-outbox.json`](bench/03-outbox.json) | `killtests/03-outbox.sh` |
| Asking for an effect until it is safely held, 2,192 runs | median 1.74 ms, 7.9 ms at the 99th percentile | — | [`docs/bench/03-outbox.json`](bench/03-outbox.json) | `killtests/03-outbox.sh` |
| Three copies of the running shop made at once, until all three run, one run | 1,097 ms | — | [`docs/bench/04-three-copies.json`](bench/04-three-copies.json) | `killtests/04-three-copies.sh` |
| An undo until the session is readable again, 5 runs | median 205 ms | — | [`docs/bench/02-session.json`](bench/02-session.json) | `killtests/02-session.sh` |
