# Undo for AI agents

**Let an agent try risky fixes on copies of a live machine. Nothing happens outside until you say so.** Keep the one that
worked. The others never happened, inside the machine or outside it. Built on [virtax](https://virtax.dev) for its holiday
hackathon, December 2026.

A shop is jammed. 37 orders exist only in its memory, so a restart would lose them. We copy the running machine three times
and try another fix in each. This is a real run, on a real virtax:

```
restart       it holds  0 orders and would charge 19 times: 18 missed
charge-again  it holds 37 orders and would charge 56 times: 19 charged more than once
read-comma    it holds 37 orders and would charge 37 times: right
```

All three copies have charges waiting to go out. **The payment company has heard nothing.** We keep the third, and
kill our own gateway while its payments go out. The payment company's log ends at exactly 37: nobody missed, nobody
charged twice. The other two copies left no trace. [The script](killtests/04-three-copies.sh) also checks that the winner is
still the same process, with all its orders.

virtax copies and rewinds a machine. It cannot rewind what the machine told the world: a payment that was sent stays sent.
So an agent's machine here can reach nothing but a gateway, which holds each request and ties it to the checkpoint it
depends on. The hard part is keeping the two in agreement through copies, undos and crashes.

**The programs in the machine need no change.** `curl`, `wget`, Python and Node call `https://api.example.com` as they always do.
The gateway answers in the website's place, and the request is held whole for a person to review:

```
eff_7  held  api.payments.example
  > POST /v1/charges
  > content-type: application/x-www-form-urlencoded
  | euros=5
```

They send no key, so a checkpoint must never fall between a request and its answer, and a copy must not wait on a connection
that died with its old address. [How we solved both](docs/14-ordinary-programs.md), and what still does not work.

```
$ undo checkpoint $SHOP jammed      # memory, processes and disks
$ undo fork cp_1                    # a copy that goes on from there; as many as you like
$ undo checkpoint $COPY repaired     # cp_4: the copy, once a fix has been tried in it
$ undo review cp_4                  # what this copy would send, in full
$ undo commit cp_4 eff_1,eff_2,…    # exactly that is sent, in order; every other copy is given up
$ undo back $MACHINE cp_1           # or: put a machine back, and discard what it asked for since
```

## How it is built

| Part | What it does | Where | The trick |
|---|---|---|---|
| The ledger | Remembers which effects an agent asked for, on which history, and what became of each. A pure state machine: no I/O, no clock, no randomness; it refuses what must not happen. | [`src/ledger.ts`](src/ledger.ts), [`src/store.ts`](src/store.ts) | Every command is one event, written to disk before anyone hears of it: a crash leaves it wholly done or not done at all. |
| The gateway | A virtax host service, and the only thing an agent's machine can reach. It answers in the websites' names, over HTTPS, and holds what was asked for a person to review. | [`src/gateway.ts`](src/gateway.ts) | Two doors: machines reach the service's address; the operator's door is a Unix socket that only root and the gateway may open. |
| The controller | Moves machines and the ledger together: start, checkpoint, undo, fork. | [`src/controller.ts`](src/controller.ts) | The ledger always goes first and every step can be done again: killed anywhere, run again with the same words and it finishes the work. |
| Ordinary programs' connections | `curl`, `wget`, Python and Node send no key, so a checkpoint must never fall between a request and its answer. | [`src/lines.ts`](src/lines.ts) | While a machine's gate is closed, new requests wait; the gate counts as closed only once every request taken has its answer read. |
| The sender | Releases committed effects to the outside, one at a time, in order. | [`src/sender.ts`](src/sender.ts) | An effect is on disk as `sending` before the first byte leaves. |
| The dead-connection closer | After an undo or a fork, closes the connections a copy brought along, whose address it no longer has. | [`guest/cut.c`](guest/cut.c) | Takes each stale socket from the process that holds it (`pidfd_getfd`) and shuts it down; the program sees what it sees when any server breaks off. |
| The command line | The operator's commands: `start`, `checkpoint`, `ls`, `fork`, `review`, `commit`, `back`, `settle`, `pass`, `clean`. | [`src/cli.ts`](src/cli.ts) | `undo` is `sudo -E node src/cli.ts`: only root may open the gateway's socket. |
| The tests | Random histories, kills at every step that matters, faults planted on purpose. | [`test/`](test) | The world below keeps its own books and never reads the ledger's opinion. |
| The kill-tests | The same promises on a real virtax, with the gateway and the undo killed at every step, and the numbers recorded. | [`killtests/`](killtests) | Each run writes its raw numbers to `.results/`; the committed copies live in [`docs/bench`](docs/bench). |

## What it promises

1. Nothing leaves that was not committed, and a commit releases exactly what was reviewed.
2. An effect discarded by an undo never leaves. One that had already left is named by the undo.
3. At most one branch is committed at a time. Only an undo, which names what has left, can give up a committed one.
4. The effects before a checkpoint are exactly those the machine remembers there.
5. All of this holds after a crash at any step. An effect whose fate cannot be known is called `unknown`, not guessed.

**What it does not:** a released effect cannot be undone, a commit is ordered but not atomic, and only what goes through the
gateway is held. The full list is in [doc 13](docs/13-attack.md#what-we-still-cannot-promise).

## Try it

Each step stands on the ones before it.

```sh
# 1. The tests, anywhere (Node 24 or later):
npm ci --ignore-scripts && npm run check && npm test

# 2. The smallest unit — how an ordinary program's connection survives a gate.
#    No virtax needed:
node --test test/lines.test.ts

# 3. One end-to-end action, on a real virtax, on a Linux server you can spare:
#    x86-64, KVM, kernel 6.17 or later (Ubuntu 26.04 has it), Docker, Node 24,
#    and sudo without a password. This installs virtax on it and runs the demo:
npm ci --ignore-scripts
infra/up.sh
source .virtax/env
killtests/04-three-copies.sh

# 4. The benchmark — the five kill-tests are the benchmark. Each writes its raw
#    numbers to .results/; the committed copies are docs/bench/*.json:
killtests/01-platform.sh
killtests/02-session.sh
killtests/03-outbox.sh
killtests/04-three-copies.sh
killtests/05-normal-programs.sh

# 5. Live: there is no live URL — this is a machine you run, not a website. The
#    standing proof is the virtax workflow, which installs virtax from nothing on a
#    free GitHub runner and runs steps 1 to 4 on every push:
#    .github/workflows/virtax.yml
```

## Numbers

Every number below was measured on our own runs, single runs on GitHub runners with 4 CPUs, themselves virtual machines.
Where the baseline is `—`, we measured no alternative and give the number as it is. The agent and the fixes are scripts,
not a model. Raw results: [docs/bench](docs/bench).

| Metric | Measured | Baseline | Source file | Rerun command |
|---|---|---|---|---|
| Random histories of asking, checkpoint, undo, fork, commit and crash, checked after every step against books the ledger cannot read | 0 broken promises in 100,000 histories with 570,458 crashes | six faults put in on purpose, five in the ledger and one in the checkpoint rule for ordinary programs: each one noticed | [`test/histories.test.ts`](test/histories.test.ts) | `HISTORIES=25000 SEED=1000000 npm test` (also seeds 2, 3 and 4 million) |
| The gateway killed with SIGKILL at each step that matters | nothing sent twice under two keys, nothing lost silently | — | [`test/gateway.test.ts`](test/gateway.test.ts) | `npm test` |
| **On a real virtax:** the jammed shop above, with the gateway killed after 10 of 37 payments and one of them in doubt | 37 payments, one for each customer, and nothing from the other copies | the same demo's other fixes, in the run quoted above: restart charges nobody for 18 orders, charge-again charges 19 customers twice | [`docs/bench/04-three-copies.json`](docs/bench/04-three-copies.json) | `killtests/04-three-copies.sh` |
| **On a real virtax:** an agent that never stops asking, through 12 undos, with the gateway killed 3 times and the undo command 6 times | the receiver got steps 1 to 2,192, once each and in order; 1,560 undone ones never left | — | [`docs/bench/03-outbox.json`](docs/bench/03-outbox.json) | `killtests/03-outbox.sh` |
| **On a real virtax:** an unchanged Python loop, with no key and no time limit, calling a website over HTTPS through 12 undos that each broke a call off | the website got steps 1 to 1,775, once each and in order; with the gateway killed 3 more times, the one request made twice was marked for the reviewer | — | [`docs/bench/05-normal-programs.json`](docs/bench/05-normal-programs.json) | `killtests/05-normal-programs.sh` |
| **On a real virtax:** an agent's session that exists only in memory, damaged and undone | the same process goes on from the same thought | — | [`docs/bench/02-session.json`](docs/bench/02-session.json) | `killtests/02-session.sh` |
| A fork of a running machine, until it is usable | 204 ms | a new machine from nothing: 1,271 ms cold boot | [`docs/bench/01-platform.json`](docs/bench/01-platform.json) | `killtests/01-platform.sh` |
| A checkpoint of the running agent, 12 runs | median 79 ms, slowest 192 ms | — | [`docs/bench/03-outbox.json`](docs/bench/03-outbox.json) | `killtests/03-outbox.sh` |
| An undo, until virtax reports the machine running, 6 runs | median 128 ms, slowest 132 ms | — | [`docs/bench/03-outbox.json`](docs/bench/03-outbox.json) | `killtests/03-outbox.sh` |
| Asking for an effect until it is safely held, 2,192 runs | median 1.74 ms, 7.9 ms at the 99th percentile | — | [`docs/bench/03-outbox.json`](docs/bench/03-outbox.json) | `killtests/03-outbox.sh` |
| Three copies of the running shop made at once, until all three run, one run | 1,097 ms | — | [`docs/bench/04-three-copies.json`](docs/bench/04-three-copies.json) | `killtests/04-three-copies.sh` |
| An undo until the session is readable again, 5 runs | median 205 ms | — | [`docs/bench/02-session.json`](docs/bench/02-session.json) | `killtests/02-session.sh` |

## One honest negative result

**A declined effect blocks every effect after it, until a person lets them go on.** A commit releases effects in order, and
nothing skips past a "no": while one effect is declined, the next one sits in the ledger, approved but not sent, until a
person runs `undo pass`. `test/gateway.test.ts` checks this — after a rejection the next effect waits
([the attack doc](docs/13-attack.md#what-we-still-cannot-promise) keeps the full list of what we cannot promise).

## How it uses virtax

- **Points** are the checkpoints: memory, processes and disks at one instant. Undo and forks are machines started from them.
  ([`src/controller.ts`](src/controller.ts))
- **A host service** is the gateway. Machines reach it with egress shut, and `WhoIs` tells it which machine is asking.
  ([`src/gateway.ts`](src/gateway.ts), [`infra/up.sh`](infra/up.sh))
- **Exec and files in the machine** give ordinary programs the websites' names and our certificate, and after an undo close
  the connections that virtax's new address leaves dead. ([`src/controller.ts`](src/controller.ts), [`guest/cut.c`](guest/cut.c))
- **Egress and networks** make it the only way out: egress lets nothing out, and each machine has a network of its own.
  ([`src/controller.ts`](src/controller.ts))
- **Copy-on-write disks** make each branch's disk a copy that costs nothing until it is written.

[The spec](docs/11-project-spec.md) explains the protocol. The code is small: start with [`src/ledger.ts`](src/ledger.ts).

## What comes next: guess and rewind

*Planned, not built, unproven.* A held request has no real answer yet, so a program that needs one is stuck. We want to give it a
believable answer at once and let it go on. If the true answer turns out different after the commit, the machine goes back to the
moment it asked, memory included, and gets the true one. A processor does this when it runs ahead on a guess.
[The plan, and the experiment that decides](docs/15-guess-and-rewind.md).

## What was built during the hackathon

Everything in this repository was made during the hackathon, from 22 December 2026. It uses the `virtax` SDK and no other
library at run time. The one thing we did not build is the next step: guess and rewind is a plan and an experiment, nothing
running.

## Where the ideas come from

Holding a VM's output until its checkpoint commits is from [Remus](https://www.usenix.org/legacy/event/nsdi08/tech/full_papers/cully/cully_html/index.html) (2008).
[Cordon](https://arxiv.org/abs/2606.17573) and [AaOS](https://arxiv.org/abs/2612.14107) give agents an outbox, and [Atomix](https://arxiv.org/abs/2602.14849)
releases only the winning branch's effects. Our part is joining these with memory-inclusive points at the edge of the machine, and testing the join.

## For the team

[GOAL](GOAL.md) · [PLAN](PLAN.md) · [VISION](VISION.md) · [CONTRIBUTING](CONTRIBUTING.md) · [AGENTS](AGENTS.md)

## How we got here

| # | Doc | What's in it |
|---|---|---|
| 1 | [Event brief](docs/01-event-brief.md) | Rules, dates, prizes, judging criteria, submission requirements |
| 2 | [The judges](docs/02-judges.md) | Who scores us: the virtax/boxd team, their backgrounds, values, what impresses them |
| 3 | [Competition landscape](docs/03-competition.md) | What virtax is, what others are already building, where the gaps are |
| 4 | [Winning patterns](docs/04-winning-patterns.md) | Past winners of comparable hackathons, the Arcy deep-dive, what actually wins |
| 5 | [Accessibility angle](docs/05-accessibility-angle.md) | Honest assessment of the social-impact angle |
| 6 | [Ideas & scoring](docs/06-ideas-and-scoring.md) | The 3 candidates, the scoring matrix, the winner |
| 7 | [Premortem](docs/07-premortem.md) | "It failed — here's why": 7 failure modes analyzed, and the plan fixes |
| 8 | [Proposed plan](docs/08-plan.md) | The spike-first schedule (draft, pending team confirmation) |
| 9 | [Arcy deep-dive](docs/arcy-deep-dive/00-overview.md) | Learning-only analysis of the Arcy winner: architecture, frontend/UX craft, team tooling, product strategy — **concepts only, zero code copied** |
| 10 | [Head-to-head](docs/10-head-to-head.md) | Premortem × 10 agents: "Undo for agents" vs "Sandbox platform" — verdict, fixes, prior-art map, kill-tests |
| 11 | [Project spec](docs/11-project-spec.md) | The selected product: architecture, demo script, honest-claims contract, scope boundaries |
| 12 | [Kill-tests](docs/12-kill-tests.md) | The 48-hour battery to run before writing any code — with exact commands and decision rules |
| 13 | [The idea under attack](docs/13-attack.md) | Six agents against the idea: what broke, what changed, prior art, what we cannot promise |
| 14 | [Ordinary programs](docs/14-ordinary-programs.md) | How programs that know nothing of us are held, and what does not work |
| 15 | [Guess and rewind](docs/15-guess-and-rewind.md) | The next step, not built: believable answers at once, and a rewind when one was wrong |
