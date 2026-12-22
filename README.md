# Undo for AI agents

**Nothing an AI agent asks of the outside world leaves until a person commits it. Undo puts its machine back, memory
included, and discards everything it asked for since.** Built on [virtax](https://virtax.dev) for its holiday hackathon,
December 2026.

virtax can rewind a machine, but not what the machine told the world: a payment that was sent stays sent. So here the
agent's machine can reach nothing but a gateway, which holds each request and ties it to the checkpoint it depends on.

```
$ undo checkpoint $M "before the refund"
cp_4
  … the agent asks for three payments, then breaks its own machine …
$ undo back $M cp_4
mch_8bec44f596a9066c1b48          # running again, memory and all; the payments never left
$ undo review cp_9                # what would leave, in full
$ undo commit cp_9 eff_7,eff_8    # exactly that leaves, in order; every other branch is given up
```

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
| Random histories of asking, checkpoint, undo, fork, commit and crash, checked after every step against separate books | 0 broken promises in 100,000 histories with 719,298 crashes | `HISTORIES=25000 SEED=1000000 npm test` (also seeds 2, 3 and 4 million) |
| Five faults put into the ledger on purpose | Each one noticed | `npm test` |
| The gateway killed with SIGKILL at each step that matters | Nothing sent twice under two keys, nothing lost silently | `npm test` |
| **On a real virtax:** an agent that never stops asking, through 12 undos, with the gateway killed 3 times and the undo command 6 times | The receiver got steps 1 to 2,192, once each and in order; 1,560 undone ones never left | `killtests/03-outbox.sh` |
| **On a real virtax:** an agent's session that exists only in memory, damaged and undone | The same process goes on from the same thought | `killtests/02-session.sh` |

| Time | Median | Slowest |
|---|---|---|
| Checkpoint, not counting tries that a kill cut short | 79 ms | 192 ms |
| Undo, until virtax reports the machine running, not counting the 6 killed | 128 ms | 132 ms |
| Asking for an effect until it is safely held | 1.7 ms | 7.9 ms (99th percentile) |

One run on a GitHub runner with 4 CPUs (AMD EPYC 7763), itself a virtual machine; another run measured 120, 98 and 1.4 ms.
The agent is a script, not a model. Raw results: [docs/bench](docs/bench).

## Run it

**The tests, anywhere** (Node 24 or later):

```sh
npm ci --ignore-scripts && npm run check && npm test
```

**On a real virtax**, on a Linux server you can spare: x86-64, KVM, kernel 6.17 or later (Ubuntu 26.04 has it), Docker, Node 24,
and sudo without a password. This installs virtax on it.

```sh
npm ci --ignore-scripts
ROUTES='{ pay = { url = "http://127.0.0.1:9100/pay" } }' infra/up.sh
source .virtax/env
killtests/03-outbox.sh
```

`undo` is `sudo -E node src/cli.ts`: it opens the gateway's socket, which only root and the gateway may.

No server? The [`virtax` workflow](.github/workflows/virtax.yml) does the same on a free GitHub runner, from nothing.

## How it uses virtax

- **Points** are the checkpoints: memory, processes and disks at one instant. Undo and forks are machines started from them.
- **A host service** is the gateway. Machines reach it with egress shut, and `WhoIs` tells it which machine is asking.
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
