# Undo for AI agents

**Let an agent try risky fixes on copies of a live machine. Nothing happens outside until you say so.** Keep the one that worked. The
others never happened, inside the machine or outside it. Built on [virtax](https://virtax.dev) for its holiday hackathon, December 2026.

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
$ undo hold $MACHINE waiting        # or: saved, then asleep while a person decides; the commit wakes it
```

While a person reads what an agent did, the agent's machine does not have to burn a worker. `undo hold` saves it,
memory included, and hibernates it: it holds no processors and no memory on any worker, and the world keeps nothing
new from it. A sleeping machine still costs what it keeps: its disks and its saved memory sit in the pool. When the
person commits, the machine wakes and the same process carries on. Its connections died in the sleep, as a copy's
do, and the same program sees an ordinary network error.

## What comes next: guess and rewind

*Planned, not built.* A held request has no real answer yet, so a program that needs one is stuck. We want to give it a believable
answer at once and let it go on. If the true answer turns out different after the commit, the machine goes back to the moment it asked, memory
included, and gets the true one. A processor does this when it runs ahead on a guess. [The plan, and the experiment that decides](docs/15-guess-and-rewind.md).

## What it promises

1. Nothing leaves that was not committed, and a commit releases exactly what was reviewed.
2. An effect discarded by an undo never leaves. One that had already left is named by the undo.
3. At most one branch is committed at a time. Only an undo, which names what has left, can give up a committed one.
4. The effects before a checkpoint are exactly those the machine remembers there.
5. All of this holds after a crash at any step. An effect whose fate cannot be known is called `unknown`, not guessed.

**What it does not:** a released effect cannot be undone, a commit is ordered but not atomic, and only what goes through the
gateway is held. The full list is in [doc 13](docs/13-attack.md#what-we-still-cannot-promise).

## How we know

| Check | Result | Run it |
|---|---|---|
| Random histories of asking, checkpoint, undo, fork, commit and crash, checked after every step against separate books | 0 broken promises in 100,000 histories with 570,458 crashes | `HISTORIES=25000 SEED=1000000 npm test` (also seeds 2, 3 and 4 million) |
| Six faults put in on purpose, five in the ledger and one in the checkpoint rule for ordinary programs | Each one noticed | `npm test` |
| The gateway killed with SIGKILL at each step that matters | Nothing sent twice under two keys, nothing lost silently | `npm test` |
| **On a real virtax:** the jammed shop above, with the gateway killed after 10 of 37 payments and one of them in doubt | 37 payments, one for each customer, and nothing from the other copies | `killtests/04-three-copies.sh` |
| **On a real virtax:** an agent that never stops asking, through 12 undos, with the gateway killed 3 times and the undo command 6 times | The receiver got steps 1 to 2,192, once each and in order; 1,560 undone ones never left | `killtests/03-outbox.sh` |
| **On a real virtax:** an unchanged Python loop, with no key and no time limit, calling a website over HTTPS through 12 undos that each broke a call off | The website got steps 1 to 1,775, once each and in order. With the gateway killed 3 more times, the one request made twice was marked for the reviewer | `killtests/05-normal-programs.sh` |
| **On a real virtax:** an agent's session that exists only in memory, damaged and undone | The same process goes on from the same thought | `killtests/02-session.sh` |

| Time | Median | Slowest |
|---|---|---|
| Checkpoint, not counting tries that a kill cut short | 79 ms | 192 ms |
| Undo, until virtax reports the machine running, not counting the 6 killed | 128 ms | 132 ms |
| Three copies of the running shop made at once, until all three run | 1.1 s, one run | |
| Asking for an effect until it is safely held | 1.7 ms | 7.9 ms (99th percentile) |

Single runs on GitHub runners with 4 CPUs, themselves virtual machines; another run measured 120, 98 and 1.4 ms for the first, second and last.
The agent and the fixes are scripts, not a model. Raw results: [docs/bench](docs/bench).

## Run it

**The tests, anywhere** (Node 24 or later):

```sh
npm ci --ignore-scripts && npm run check && npm test
```

**On a real virtax**, on a Linux server you can spare: x86-64, KVM, kernel 6.17 or later (Ubuntu 26.04 has it), Docker, Node 24,
and sudo without a password. This installs virtax on it.

```sh
npm ci --ignore-scripts
infra/up.sh
source .virtax/env
killtests/04-three-copies.sh
```

`undo` is `sudo -E node src/cli.ts`: it opens the gateway's socket, which only root and the gateway may.

No server? The [`virtax` workflow](.github/workflows/virtax.yml) does the same on a free GitHub runner, from nothing.

## How it uses virtax

- **Points** are the checkpoints: memory, processes and disks at one instant. Undo and forks are machines started from them.
- **Hibernate and wake** put an agent to sleep while a person decides: no processors and no worker's memory while it
  waits, its disks and its saved memory in the pool, and it wakes into a world whose held effects went out.
- **A host service** is the gateway. Machines reach it with egress shut, and `WhoIs` tells it which machine is asking.
- **Exec and files in the machine** give ordinary programs the websites' names and our certificate, and after an undo close
  the connections that virtax's new address leaves dead.
- **Egress and networks** make it the only way out: egress lets nothing out, and each machine has a network of its own.
- **Copy-on-write disks** make each branch's disk a copy that costs nothing until it is written.

[The spec](docs/11-project-spec.md) explains the protocol. The code is small: start with [`src/ledger.ts`](src/ledger.ts).

## Where the ideas come from

Holding a VM's output until its checkpoint commits is from [Remus](https://www.usenix.org/legacy/event/nsdi08/tech/full_papers/cully/cully_html/index.html) (2008).
[Cordon](https://arxiv.org/abs/2606.17573) and [AaOS](https://arxiv.org/abs/2612.14107) give agents an outbox, and [Atomix](https://arxiv.org/abs/2602.14849)
releases only the winning branch's effects. Our part is joining these with memory-inclusive points at the edge of the machine, and testing the join.

## What is new

Everything in this repository was made during the hackathon, from 22 December 2026. It uses the `virtax` SDK and no other
library at run time.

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
