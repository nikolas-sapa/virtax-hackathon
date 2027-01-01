# 22 — The guest clock

1 January 2027, for [#136](https://github.com/nikolas-sapa/virtax-hackathon/issues/136). The fork-honesty
probe ([#141](https://github.com/nikolas-sapa/virtax-hackathon/issues/141), [kill-test 18](../killtests/18-fork-honesty.sh))
drew random values and watched about fifteen seconds. This is the next question a virtax engineer asks:
**what does a program see when it asks the time, on a machine that was forked while mid-request?**

## What virtax offers, from its own words

The services page of the docs describes exactly the hook this needs, two kinds of it
([sources/virtax-docs-services.md](../sources/virtax-docs-services.md), copied verbatim from
docs.virtax.dev/setup/services.md):

- A **host service** runs "once on every worker, as a process" and is reached "at one address, the same
  on every worker" (sources/virtax-docs-services.md:9, :21). The cluster operator adds it as a
  `[[cluster.host_services]]` table in `cluster.toml`, with a name, an `at` address of the machines' block
  and an OCI image (sources/virtax-docs-services.md:30, :46). A machine's packets reach it with the
  machine's own address as their source, which is how the service learns who calls
  (sources/virtax-docs-services.md:71).
- A **guest service** runs inside each `oci` machine that is given it, started by init, and is told of
  three moments in a machine's life (sources/virtax-docs-services.md:85, :105): before a point is taken,
  **after a machine starts from a point — a fork** — and after a wake from hibernation. That
  `after-start-from-point` hook is the moment uchron's deterministic clock would be set: a guest service
  that pins the machine's clock to the point's instant, once per fork.

So the mechanism is real, and we already run one of each kind's shape: our gateway is itself a host
service, registered the same way and reached at `10.64.255.200` by the machines
([infra/up.sh](../infra/up.sh)).

## What we built

The smallest clock service the platform allows: **one host service, answering the worker's own clocks
over HTTP** ([infra/clock.c](../infra/clock.c), built by [infra/Dockerfile.clock](../infra/Dockerfile.clock)
as one static binary on `scratch`). A machine asks `http://10.64.255.201/now` and is answered

```json
{"unix":1767225600.123456,"mono":98765.432100,"caller":"10.64.3.7"}
```

with `unix` from `CLOCK_REALTIME` and `mono` from `CLOCK_MONOTONIC` — a clock a fork cannot set back.
`/now?wait=N` holds the answer up to ten seconds, so a machine can be forked with an ask genuinely in
flight. It registers beside the gateway in `infra/up.sh` when `CLOCK=yes`, which
[killtests/routes.sh](../killtests/routes.sh) sets for its test alone: no other kill-test's server
gains a service it did not have.

**[Kill-test 20](../killtests/20-guest-clock.sh)** watches a full minute, across the fork and under load:

1. A machine asks the clock ten times, once a second; every ask records what the machine's own kernel
   said (`time.time()`) next to what the host said.
2. It starts an ask that holds twenty seconds, and is checkpointed and forked while that ask is in
   flight. The fork wakes with the ask still in its memory.
3. Both machines ask fifty more times, and the middle of the minute draws from the kernel's pool in
   both, as a program that works hard would (kill-test 18's load).

The checks: every clock — the host's and each machine's kernel's — moved strictly forward across the
fork; the fork's first answer is of a time **after** the last one before it; and the machine's time
stayed near the host's before the fork, after it and under load. What the in-flight ask came back as,
in each machine, is recorded rather than asserted — it is in the run's artifact
([`docs/bench/20-guest-clock.json`](../docs/bench/20-guest-clock.json), with both machines' raw records).

## What the measurements said

The run that goes with this doc: [run 53206189290](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/53206189290),
kill-test 20 on a real virtax 0.1.21, 2 January 2027. All 13 checks passed
([`docs/bench/20-guest-clock.json`](../docs/bench/20-guest-clock.json), both machines' raw records under
`docs/bench/runs/2027-01-01/raw/20-guest-clock/`). The short of it:

- **A fork's clock does not stall and does not hold.** The clock ran strictly forward in the source and
  in the fork, on the host's word and by each machine's own kernel. The fork's first answer came
  **4.71 s past the point's instant**, not at it. A program that asks the time on a forked machine is not
  frozen at the moment it was copied: it sees time go on. That is the friendly answer for an ordinary
  program, and it is the hostile one for a deterministic replay — the fork's clock cannot be trusted to
  repeat the point's time, because it does not.
- **The drift a program can see is small.** Machine against host, worst ask in the minute:
  **28 ms before the fork, 18 ms in the source after it, 23 ms in the fork** — and the load was real:
  1,657 pool loops in the source and 1,587 in the fork in the twenty seconds the watch ran under it.
- **The ask that was in flight at the fork broke in the copy.** In the source, the held ask came back
  whole with the host's answer. In the fork, the same ask, still waiting in its memory, got
  `RemoteDisconnected: Remote end closed connection without response` — what any program sees when a
  server breaks a connection off, the same answer [`guest/cut.c`](../guest/cut.c) hands a program after
  a rewind. A program that dials again is answered with a time that has moved on.

**When a program would need uchron's clock service:** a deterministic replay wants the opposite of what
virtax does. It wants the fork to wake believing it is still at the point's instant, so the replayed
decisions line up with the recorded ones. Nothing in virtax gives that today — the fork's clock moves
forward — and nothing in our gateway needs it. The place to build it is a **guest service** with the
`after-start-from-point` hook, pinning the machine's clock once per fork
(sources/virtax-docs-services.md:105). We did not build that tonight: the host service above measures
the truth about time; holding time for a machine's programs would mean reaching into the kernel's clocks
from inside the machine, which is a different and larger thing, and it is named here as the gap it is.

## Why our gateway's answers do not depend on the clock

The gateway never reads a clock to decide anything that matters. A guess is answered **from the ledger**:
the ledger records the request when it arrives (docs/15-guess-and-rewind.md:80), knows which machines
went on from the guess, puts back the one that is alive, and lets nothing leave that any of them asked
for since (docs/15-guess-and-rewind.md:88). When the true answer comes, the sender puts the true ids in
place of the made-up ones and compares against what the ledger kept. After a crash the journal is read
back and the chain is checked against the rows
([src/store.ts](../src/store.ts)), and the gateway runs its recovery from it at start
([src/gateway.ts](../src/gateway.ts)). What a program waits on is the ledger's word and the wire's
owner — the gateway reads who owns the wire, not what a machine remembers, and not what a clock says
([docs/18-security.md](18-security.md)). A wrong clock can slow a retry; it cannot make the gateway
believe a guess was right.

## Multi-worker hand-over

The fleet run found where a single worker ends: a GitHub runner's worker refuses machines past about
two dozen with its own line, `no worker has room for the machine`
([PR #176](https://github.com/nikolas-sapa/virtax-hackathon/pull/176), [the run that shows it](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/53157525633)).
What a multi-worker virtax would need **from virtax**: workers with room for the fleet, and the shared
pool behind them — the same things PR #176 asks for; nothing of ours. What it would need **from us**:
nothing in the gateway's design. The gateway is a host service, so virtax itself runs one copy of it on
every worker, at one address that is the same on every worker
(sources/virtax-docs-services.md:9, :21, and [infra/up.sh](../infra/up.sh), which registers it); a
machine that moves between workers dials the same address and is known to the new worker's gateway by
its address, the worker's word and never the caller's ([src/gateway.ts](../src/gateway.ts)). And the
ledger is outside the machines: it is the gateway's own journal, beside the service's config on the
worker ([src/gateway.ts:514-516](../src/gateway.ts)), in the directory virtax gives the host service and
keeps through its restarts (sources/virtax-docs-services.md:55). The honest gap: that journal is one per
worker. Forkex's collector-and-hand-over-journals story would want one record that crosses workers, and
merging per-worker journals by machine id is work we have not done — tonight's fleet is one worker, and
these are one-worker measurements.

## How to run it

```sh
source killtests/routes.sh 20-guest-clock && infra/up.sh && source .virtax/env
killtests/20-guest-clock.sh
```

or on CI, `gh workflow run virtax.yml -f only=20-guest-clock` on the branch. The clock is in no
kill-test's way: it is added to the server only for its own test.
