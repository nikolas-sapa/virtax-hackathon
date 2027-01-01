# Undo for AI agents — selective rollback across running VMs

[![virtax](https://github.com/nikolas-sapa/virtax-hackathon/actions/workflows/virtax.yml/badge.svg)](https://github.com/nikolas-sapa/virtax-hackathon/actions/workflows/virtax.yml)
[![ten times](https://github.com/nikolas-sapa/virtax-hackathon/actions/workflows/ten-times.yml/badge.svg)](https://github.com/nikolas-sapa/virtax-hackathon/actions/workflows/ten-times.yml)

**Watch it run — the submission video, 2:54:** [undo-hackathon-video-final.mp4](https://github.com/nikolas-sapa/virtax-hackathon/releases/download/demo-video/undo-hackathon-video-final.mp4)

> **100,000** random histories, 532,904 simulated crashes, and no promise broken. When a mistake had spread, three of four machines went back by themselves, and their programs answered again **1.1 seconds** after the no — the median of ten runs. [The numbers](#numbers)

A shop hears “paid” and tells a warehouse to ship. Then the bank declines the card. **Undo restores the running machines that could have acted on the mistake, memory included. The others keep working.** The courier never gets the order. [One run with a real AI, word for word](docs/agent-damage.md).

A virtax host service holds external actions such as payments and shipments for approval. On configured routes it saves the VM and gives the program a predicted answer so work can continue. If reality differs, the same process hears the actual answer after rollback.

**What crosses the boundary?** Group members exchange messages through the gateway while they work. Explicitly allowed requests such as model calls go out immediately and can expose data. A question to Claude (`POST /v1/messages`) that asks Anthropic itself to act, such as to open a page, is refused. Undo cannot retract what went out, nor any action already sent. [Security and limits](docs/18-security.md#the-hole-for-an-agents-model)

![The demo with four machines, at the moment when the bank refuses the helmet. The shop has gone back, the warehouse and the workshop are going back, and the buyer, who could not have heard of it, keeps running.](docs/spread.jpg)

It runs on [virtax](https://virtax.dev), which captures the memory and disks of running machines. We made it for virtax's holiday hackathon, December 2026.

**Contents:** [In one minute](#the-project-in-one-minute) · [What it can do](#what-it-can-do) · [Why not them](#why-not-them) · [See it](#see-it) · [Try it](#try-it) · [Numbers](#numbers) · [How it works](#how-it-works) · [How it is built](#how-it-is-built) · [What it promises](#what-it-promises) · [What is new](#what-is-new) · [Read more](#read-more)

## The project in one minute

**The problem.** You cannot fully trust an AI agent with real actions, because a payment or an e-mail cannot be taken back. If a person has to approve each one first, the agent stands still and waits.

**What we built.** The agent works in a virtax machine whose only way out is our gateway. The gateway holds its payments and orders, saves the running machine, and answers with a guess, such as "paid". The agent goes on at once, and nothing has left yet.

**When a guess was wrong.** The bank says no, and by then the agent has told other machines. The gateway knows who heard from whom. Every machine that could have heard of the mistake goes back to just before it did, with its files, its running programs and its memory, the AI's included. The others never stop. Then the agent hears the truth, and carries on.

**Why it is hard.** The machines and the outside world must still agree when something crashes half-way. We checked 100,000 random histories with 532,904 simulated crashes, and no promise was broken ([the numbers, and how to get them again](docs/bench/runs/2027-01-01/manifest.md)). On a real virtax we also kill the gateway and the undo at every step that matters.

**Who can use it.** Programs that call websites over HTTP or HTTPS, without changing them: Claude Code, `curl`, Python, Node. A person says once which requests may get a guess.

## What it can do

**1. Undo a mistake that has spread.** Machines talk to each other. A shop charges a card. The gateway saves its machine and answers "paid" at once, which is a guess, and the shop tells the warehouse. The warehouse books a courier and tells the bookkeeper. Then the bank says no, and three machines believe something false.

**Every machine that could have heard of it goes back to just before it first could, by itself. The others keep running.** The programs are ordinary ones and know nothing of us. On a real virtax three of four machines went back, and their programs answered again 1.1 seconds after the no, the median of ten runs (4.3 seconds in the one run in which we killed our gateway twice), the courier never heard of the refused order, and the fourth machine, which had asked the warehouse something earlier, kept running. In the end the three remember what they would have remembered if everybody had waited for the bank, but for the ids that we made up for the charges.

The same mistake, handled in three ways, [ten runs](docs/19-a-belief-that-spread.md#the-same-mistake-in-three-ways) on GitHub's servers. A person took 10 seconds to look after the last order:

| | The shop gets an error, and corrects itself | All four go back (we imitate that) | Ours |
|---|---|---|---|
| Machines that still believe the refused order was paid | **2** | 0 | 0 |
| Parcels sent for the refused order | **1** | 0 | 0 |
| Good work lost in the fourth machine | none | **15.2 seconds** | none |
| Time for three orders | 0.8 seconds | not measured | **5.0 seconds**, for 9 saves |

These runs measure the cost of saving and the work preserved by selective rollback. They do not establish an end-to-end speedup over waiting for approval.

If every program had repair code of its own, and what left could be called off, the error would do better. The warehouse and the bookkeeper here have none. [How it works](docs/19-a-belief-that-spread.md).

**2. Guess the answer, and go back if the guess was wrong.** A program that charges a card wants an answer now, not when a person has looked. So the gateway saves the machine and answers "paid" at once. That is a guess, and the program goes on. Later one card is really declined. Here a shop with 16 orders in its memory says how it stands after that ([the run](docs/bench/runs/2026-12-23/06-guess.json)), and that it heard "declined" for order 10:

```
{"pid":11,"orders":16,"waiting":0,"jammed":"","declined":[10]}
```

The machine went back **by itself** to the moment it asked. The same program heard "declined" this time, and what it had wanted to send after the wrong guess never left. A processor does the same when it runs ahead on a guess. [How it works](docs/15-guess-and-rewind.md).

An AI agent in the machine goes back in the same way, with its memory. Claude Code did [a job with money and e-mails ten times](docs/16-numbers.md#a-job-with-traps) and never waited for approval. Each time the bank refused one transfer late, and a person refused another. Nothing wrong left in any of the ten.

**3. Do this to programs that know nothing of it.** `curl`, `wget`, Python and Node call `https://api.example.com` as they always do. The gateway answers in the website's place. You see each request in full before it leaves:

```
eff_7  held  api.payments.example
  > POST /v1/charges
  > content-type: application/x-www-form-urlencoded
  | euros=5
```

**4. Try risky fixes on copies.** A shop is stuck. Its 16 orders are only in its memory, so a restart would lose them. We copy the running machine three times and try another fix in each.

![A stuck shop is copied three times while it runs. One copy loses the orders, one would charge people twice, one is right. Only the right one's payments reach the payment company.](docs/picture.svg)

This is [a real run](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51361101346):

```
restart           it holds  0 orders and would charge  4 times: 12 missed
charge-again      it holds 16 orders and would charge 20 times: 4 charged more than once
read-comma        it holds 16 orders and would charge 16 times: right
```

The payment company has heard nothing yet. We keep the third copy, and only its payments go out. We even kill our own gateway in the middle: another one starts and finishes the work, and nobody is charged twice.

Those three fixes are scripts of ours. With `AGENT=yes` a real AI model repairs each copy. It sees the shop's error, and has to find the repair itself. This is [a real run](docs/16-numbers.md#with-real-ai-models) with Claude Opus, Sonnet and Haiku:

```
claude-opus-5-6   it holds 16 orders and would charge 16 times: right
claude-sonnet-5-6 it holds 16 orders and would charge 16 times: right
claude-haiku-5-5  it holds  0 orders and would charge 16 times: its charges are right, but its shop is dead or has lost orders
```

Haiku repaired its shop, and then killed it with a check of its own: "The shop process is gone, and I caused it." It was a copy, so nothing was lost.

## Why not them

Six neighbours each do half of this job:

- **vessi** forks a pod to start faster. We rewind the machine that is running, so a mistake that has already spread is taken back. And a fork inherits its source's seed, so a program that trusts a seed file draws the same "random" values its source did; we measured that in [kill-test 18](killtests/18-fork-honesty.sh), and the gateway reads who owns the wire instead, so a copy's memory cannot speak for the machine it was forked from.
- **uchron** repairs the history after the trust is broken. The data that left is still gone. We hold the door, and nothing leaves at all.
- **warmscene** mines the points from outside to show what happened. We change what happens.
- **forkex** counts, after the fact, which calls a rollback undid. With us the mistaken call never leaves in the first place.
- **fakespot** stops the stolen secret at the door. We answer ahead on a guess, and un-tell every machine that believed it.
- **heimdall** makes sure nothing wrong leaves, and admits it can never take a delivery back. We hold what has not left, and rewind what has.

## See it

`demo/spread.sh` shows [a mistake that has spread](#what-it-can-do), and lets you pick which one. An AI runs a small bicycle shop and charges three cards. It hears "paid" at once and tells the others, and they act on it. **When all of that has happened, you pick the payment that the bank will refuse.** The screen marks everything that is false now, in every machine. Then the bank says no, and those machines go back by themselves: all four if you picked the bicycle, three for the helmet, two for the repair. The picture at the top of this page is the same screen in a replay without machines.

![The screen of the other demo. On the left, what the AI believes: it goes back, and what it did after the moment of the no is gone. On the right, what the bank and the mail company have written down.](docs/screen.jpg)

`demo/job.sh` shows an agent preparing payments and emails while approval is pending. A shop charged eight customers twice, and the agent pays them back and writes to them. On the left is what the AI believes: it is told "done" each time, and goes on. On the right is what the bank and the mail company have written down themselves. When a person or the bank says no, the machine goes back to that moment, the AI's memory with it, and the left side empties down to there. The right side never has to. The picture is the same page in a replay of the job without a machine.

## Try it

**One install, on a server with virtax.** The server needs what **the demos** below need — the list is one paragraph down; the virtax API key needs no setting up, the install writes it. Three commands set the gateway up with your routes, in the same `ROUTES` and `SITES` that `infra/up.sh` takes (its header shows the other shapes: credentials, model calls, guesses, a group):

```sh
git clone https://github.com/nikolas-sapa/virtax-hackathon && cd virtax-hackathon && npm ci --ignore-scripts
ROUTES='{ pay = { url = "https://api.example.com/pay" } }' SITES=api.example.com infra/up.sh
source .virtax/env
```

The repository is also a package whose one command is `undo`: Node runs its TypeScript directly, nothing is compiled, so after `npm ci` the same `npx undo` prints its commands, and `npm link` puts `undo` on the PATH of any machine with node. A copied install would not work — node runs TypeScript outside node_modules only — so the command is linked, not copied. On the server the gateway's socket wants root, and the commands run the way **by hand** below runs them.

**On a Mac or Linux computer** with Node 24 or later (Ubuntu 26.04's own `apt` ships an older one; NodeSource's setup script installs 24: `curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash - && sudo apt-get install -y nodejs`). This needs no virtax, and runs our tests, random crashes included:

```sh
git clone https://github.com/nikolas-sapa/virtax-hackathon && cd virtax-hackathon
npm ci --ignore-scripts && npm run check && npm test
```

The tests also use `openssl`, `curl`, `python3`, and `gcc` with a C toolchain (`sudo apt-get install -y build-essential` on Ubuntu): one test compiles a small C program.

**The demos**, on a Linux server that you can spare: x86-64 with KVM, kernel 6.17 or later (Ubuntu 26.04 has it), 100 GB of [fast disk](docs/16-numbers.md#the-disk-matters), Docker that your user may use (on Ubuntu: `sudo apt-get install -y docker.io docker-buildx && sudo usermod -aG docker $USER`, then log in again), Node 24, `jq`, `curl`, and `sudo` without a password. It installs virtax on that server. The screen is at `http://127.0.0.1:8090` while it runs.

```sh
npm ci --ignore-scripts
demo/spread.sh                        # the four machines, with a free stand-in for the AI. It asks which payment the bank shall refuse
demo/job.sh                           # the eight customers, with a stand-in that falls into every trap
demo/rehearse.sh                      # the stuck shop and its three copies
```

With `REHEARSE_PAUSE=1` they wait for Enter between their parts. Claude Code itself runs in the first two either way. With `AGENT=yes` and an `ANTHROPIC_API_KEY` it asks a real model, which costs money: 20 to 81 cents each time for the eight customers, as it counts itself. The four machines cost 10 cents at most, in each of the two runs that there were.

**By hand**, once one of them has run:

```sh
source .virtax/env
undo() { sudo --preserve-env=VIRTAX_API,VIRTAX_API_KEY "$(command -v node)" src/cli.ts "$@"; }

undo start NAME IMAGE        # a machine that can reach nothing but the gateway; small images work: alpine and busybox
undo checkpoint MACHINE      # save it, memory and disks
undo fork CHECKPOINT         # a copy that goes on from there; as many as you like
undo review CHECKPOINT       # all that would be sent, in full
undo commit CHECKPOINT …     # send exactly that. Every other copy is given up
undo refuse EFFECT "reason"  # say no to one request that got a guess: its machine goes back to it, and hears why
                             # with --always the very same request gets the same no from then on, whatever was undone
undo forget MACHINE          # say that a machine of a group was removed: nobody waits for it, and its name is free
undo blame EFFECT            # who asked for the request, who heard of it, and what went back because of it
undo back MACHINE CHECKPOINT # or put the machine back, and forget what it asked for since
```

**Use an idle, dedicated server for benchmarking.** Cleanup removes all machines, points, disks and networks created during the run, including those created by other users.

**All kill-tests again**, and the 100,000 random histories: `infra/up.sh && ./bench.sh`. It measures each number once on your server, and removes every machine that was made while it ran. If you cut it short, [remove what it left](docs/16-numbers.md#when-a-run-is-cut-short) first. The ten runs in a row were [a workflow](.github/workflows/ten-times.yml) with ten servers. There is no website to visit: it is a system that you run.

An agent that fights the hold has six ways around the gateway: a bare address, a name outside, DNS over HTTPS, DNS over TLS, a request split in two, and the same held request again and again, fast. We tried them all from a machine behind the gateway, and every one is [blocked, held, refused, or named](docs/18-security.md#the-bypass-matrix). The proof is [the workflow](.github/workflows/virtax.yml) that installs virtax from nothing and runs it all on every pull request.

## Numbers

Measured on virtax 0.1.21, the one release every workflow pins, on GitHub's servers and on our own on Google Cloud, which is slower. Both have 4 virtual CPUs. One run, unless the row says how many; rows that say ten were [a workflow](.github/workflows/ten-times.yml) with ten servers. [All of them, with the command that measures each](docs/16-numbers.md).

| What | GitHub's servers | Our server |
|---|---|---|
| The stuck shop, with a killed gateway and a declined card | right in 10 of 10 runs | right in 10 of 10 runs, on [a faster disk](docs/16-numbers.md#the-disk-matters) than the rest of this column |
| A real AI does a job with money and e-mails, and never waits for approval | nothing wrong left in 10 of 10 runs | not run there |
| Four machines that talk to each other, and a declined card that three of them had heard was paid | right in 10 of 10 runs. With the gateway killed twice, in 1 of 1 | not run there |
| A lie that spreads by the size of the fleet: N = 16, and the fleet of 25 ([the table](#numbers), [doc 16](docs/16-numbers.md#a-lie-that-spreads-by-the-size-of-the-fleet)) | 17 machines back, all answering again in 5.8 s; the one that could not have heard never paused for more than 79 ms. The fleet: 17 of 25 rewound in 9.4 s, 8 never stopped | not run there |
| Random histories of saves, undos, copies, a person's no's and crashes, checked after every step | on [a Mac, on 1 January](docs/bench/runs/2027-01-01/manifest.md): 100,000 histories, 127,034 no's, 532,904 crashes, 0 broken promises | 0 broken promises, before a person could say no: 100,000 histories, 518,163 crashes ([the old run](docs/bench/runs/2026-12-23/00-histories.json)) |
| Random histories of saves, undos, copies, a person's no's and crashes, checked after every step | on [a Mac, on 1 January](docs/bench/runs/2027-01-01/manifest.md), in four committed runs, one per seed: 100,000 histories, 127,034 no's, 532,904 crashes, 0 broken promises | 0 broken promises in 1 run, before a person could say no: 100,000 histories, 518,163 crashes ([the old run](docs/bench/runs/2026-12-23/00-histories.json)) |
| Every call that our controller and watcher make to virtax, [broken in five ways](docs/16-numbers.md#every-call-to-virtax-broken) | on a Mac, against virtax's in-memory control plane, not a real one: 1,000 breaks at 61 places, nothing lost and nothing sent unasked | not run there |
| Faults that we put in on purpose, to test those checks | 14 of 14 noticed | 12 of the 12 there were |
| Putting a machine back after a wrong guess | median 316 ms, slowest 426 ms, 10 runs | 526 ms, 1 run |
| Saving a small running machine, 12 saves in one run | median 79 ms, slowest 192 ms | median 233 ms, slowest 1,103 ms, 1 run |
| Saving the shop of the demo for each guess | median 188 ms. The slowest one of a run took 0.7 to 2.3 seconds, 10 runs | median 428 ms, slowest 2.7 seconds, 1 run |
| A copy of a running machine, until it can be used | 204 ms, 1 run. A new machine from nothing takes 1,271 ms, 1 run | 290 ms, and 1,617 ms, 1 run |
| A call through the gateway, with nothing held | median 3.3 ms, 4.8 ms at the 95th, 177 to 365 a second. The same call straight to the website costs 4.6 ms when it opens a fresh connection every time, 0.12 ms when it keeps one. With every request held and the machine saved: 2.4 to 3.1 a second. Five runs | not run there |

A copy of a running machine, next to a new one from nothing (GitHub's servers, one run each):

```mermaid
xychart-beta
    title "A copy against a new machine, in milliseconds (lower is better)"
    x-axis ["copy of a running machine", "a new machine from nothing"]
    y-axis 0 --> 1400
    bar [204, 1271]
```

**How far a lie reaches, and what it costs to take it back.** A lie spreads from one machine to N more, in a chain,
while they work. Then the truth arrives, and every machine that could have heard of it goes back, memory included —
while one that could not have heard never stops. One run of each on a GitHub server, virtax 0.1.21
([how to get it again](docs/16-numbers.md#a-lie-that-spreads-by-the-size-of-the-fleet)):

| Machines that heard the lie | Machines in all | The lie took to spread | Un-tell, from the no to all answering | The one that never heard, longest pause |
|---|---|---|---|---|
| 2 | 4 | 1.7 s | 1.4 s | 56 ms |
| 4 | 6 | 3.6 s | 6.4 s | 57 ms |
| 8 | 10 | 5.1 s | 2.8 s | 68 ms |
| 16 | 18 | 12.1 s | 5.8 s | 79 ms |

warmscene, forkex and uchron cannot run this benchmark at all.

**The demo fleet.** 25 machines from one image, each isolated behind the gateway: a shop, 16 in the chain of the lie,
and 8 that never hear anything. **We rewound the 17 machines that could have heard it in 9.4 seconds, memory
included, and the 8 that could not have heard never stopped** — their longest pause was 61 ms. A fleet of 100 does
not fit a GitHub runner of 16 GiB: its worker refuses machines beyond about two dozen (its own line: "no worker has
room for the machine"). On a server with the room for it, one command runs it:
[`BENCH_N=100 BENCH_QUIET=12 killtests/spread-bench.sh`](docs/16-numbers.md#the-demo-fleet).

## How it works

Every request an agent's machine makes goes through the gateway, and nothing else can reach the world. A guess is saved to disk before anyone hears of it; a refusal puts the whole machine back, memory included.

```mermaid
flowchart LR
    subgraph M["the agent's machine — a virtax copy"]
        A["the agent: Claude Code,\nor curl, python, node"]
        R["the relay"]
        A --> R
    end
    R -->|"every request: held, and\nguessed where a route says so"| G["the gateway:\nthe only way out"]
    G --> H[("the ledger\non disk")]
    Y["you"] -->|"undo · fork · commit · refuse"| C["the commands"] --> H
    G -->|"on commit, in order, exactly what was reviewed"| S["the real websites"]
    H -.->|"the truth was not the guess:\nthe whole machine goes back"| R
```

The life of one wrong guess:

```mermaid
sequenceDiagram
    participant P as the program in the machine
    participant G as the gateway
    participant Y as you
    participant S as the real websites
    P->>G: pay customer 12
    Note over P,G: the machine is saved first, on disk
    G-->>P: "paid" — a guess, and the program goes on
    P->>G: write to customer 12
    G-->>P: "sent" — a guess. Nothing has left
    Y->>G: refuse the payment to customer 12
    Note over P,G: the machine goes back to the moment it asked,<br/>the memory of what came after goes with it
    G-->>P: "declined" — the true answer, and why
    P->>G: pays, and writes to, only the customers after 12
    Y->>G: commit
    Note over G,S: now, and only now, the rest goes out — in order
```

## How it uses virtax

- **Points** are the saves: memory, programs and disks at one instant. An undo and a copy are machines started from one.
- **A host service** is the gateway. Machines reach it though they can reach nothing else, and virtax's `WhoIs` says which machine is really asking — so an undo is attributed to the right machine, never to a copy that claims to be the source.
- **Egress and networks** make the gateway the only way out. Each machine has a network of its own.
- **Exec and files** put the websites' names and our certificate into the machine. After an undo they close the connections that are dead.
- **Copy-on-write disks** make the disk of a copy cost nothing until something is written.

**What we found in it.** When the connection breaks during a create, the request may still arrive later. A caller that looks for the thing first finds nothing yet, asks again, and has two. We showed it for networks and disks on a real virtax, 0.1.21 and 0.1.30, [twenty times out of twenty](docs/16-numbers.md#a-create-that-arrives-late), with a delay that we made. `undo clean` names the machines and disks that nobody knows of.

## How it is built

The hard part is that the machine and the outside world must always agree, also when something dies half-way.

| Part | What it does | Where | The trick |
|---|---|---|---|
| The ledger | Remembers which effects an agent asked for, on which history, and what became of each. A pure state machine: no I/O, no clock, no randomness; it refuses what must not happen. | [`src/ledger.ts`](src/ledger.ts), [`src/store.ts`](src/store.ts) | Every command is one event, written to disk before anyone hears of it: a crash leaves it wholly done or not done at all. |
| The gateway | A virtax host service, and the only thing an agent's machine can reach. It answers in the websites' names, over HTTPS, and holds what was asked for a person to review. | [`src/gateway.ts`](src/gateway.ts) | Two doors: machines reach the service's address; the operator's door is a Unix socket that only root and the gateway may open. |
| The controller | Moves machines and the ledger together: start, checkpoint, undo, fork. | [`src/controller.ts`](src/controller.ts) | The ledger always goes first and every step can be done again: killed anywhere, run again with the same words and it finishes the work. |
| The watcher | A service that saves a machine while a program in it waits for a guess, and puts it back when the guess was wrong. | [`src/watcher.ts`](src/watcher.ts) | It keeps no notes: killed anywhere, it is started again, asks the ledger what is left to do, and finishes it. |
| The relay | Inside the machine, between the programs and the gateway. For guessed routes and group messages. | [`guest/relay.py`](guest/relay.py) | A program's connection to it stays inside the machine, so it lives on in a copy, and the program notices nothing of a rewind. |
| Ordinary programs' connections | `curl`, `wget`, Python and Node send no key, so a checkpoint must never fall between a request and its answer. | [`src/lines.ts`](src/lines.ts) | While a machine's gate is closed, new requests wait; the gate counts as closed only once every request taken has its answer read. |
| Asking at once | An agent's question to its model can be neither held nor guessed. Where a person's route says so, it goes out and the answer streams back. | [`src/at-once.ts`](src/at-once.ts) | It is counted on disk before its first byte leaves, and the model's key is added outside the machine. |
| The sender | Releases committed effects to the outside, one at a time, in order. | [`src/sender.ts`](src/sender.ts) | An effect is on disk as `sending` before the first byte leaves. |
| The dead-connection closer | After an undo or a fork, closes the connections a copy brought along, whose address it no longer has. | [`guest/cut.c`](guest/cut.c) | Takes each stale socket from the process that holds it (`pidfd_getfd`) and shuts it down; the program sees what it sees when any server breaks off. |
| The clock | A host service that answers the worker's own time to any machine that asks, so what a forked program sees can be measured against what the host says. | [`infra/clock.c`](infra/clock.c) | It holds nothing and decides nothing. Registered beside the gateway only for kill-test 20 (`CLOCK=yes` in `infra/up.sh`); the measurement is in [docs/22](docs/22-guest-clock.md). |
| The command line | The operator's commands: `start`, `checkpoint`, `ls`, `fork`, `review`, `commit`, `refuse`, `allow`, `back`, `forget`, `settle`, `pass`, `told`, `clean`. | [`src/cli.ts`](src/cli.ts) | Only root may open the gateway's socket. A refusal is said in one line. |
| The tests | Random histories, kills at every step that matters, faults planted on purpose. | [`test/`](test) | The world below keeps its own books and never reads the ledger's opinion. |
| The kill-tests | The same promises on a real virtax, with the gateway and the undo killed at every step, and the numbers recorded. | [`killtests/`](killtests) | Each run writes its raw numbers to `.results/`; the committed copies live in [`docs/bench`](docs/bench). |

It uses no other library than `virtax` when it runs. [The spec](docs/11-project-spec.md) explains the protocol. To read the code, start with [`src/ledger.ts`](src/ledger.ts).

## What it promises

1. Nothing leaves that was not committed, and a commit releases exactly what was reviewed. The one exception is a website that a person named to be asked at once, such as an AI agent's own model, and there only the requests they named. `undo review` says how many there were.
2. An effect discarded by an undo never leaves. One that had already left is named by the undo.
3. At most one branch is committed at a time. Only an undo, which names what has left, can give up a committed one.
4. The effects before a checkpoint are exactly those the machine remembers there.
5. All of this holds after a crash at any step. An effect whose fate cannot be known is called `unknown`, not guessed.
6. A program gets a guess only where a route says so. A person wrote the guess, never a model, and the reviewer sees it as one.
7. When a guess was wrong, dependent held actions stay inside the gateway. The machine goes back to the moment it asked, and gets the true answer.
8. A person can say no to one request that got a guess, until it is committed. It never leaves, and the program that asked hears why. Of a no and a commit, exactly one counts.
9. In a group, no held action leaves while it depends on a guess that is not confirmed, whichever machine got that guess.
10. When a guess was wrong, every machine that could have heard of it goes back to just before it first could. The others keep running.

**And what it does not:**

- A guessed HTTP 200 must match the real status and body, subject to [reviewed exceptions](docs/15-guess-and-rewind.md). Use this only where response headers do not affect decisions.
- A restarted group relay can return a saved reply. An interrupted call with an uncertain result gets a 502. Check before retrying. [Recovery limits](docs/19-a-belief-that-spread.md)
- What was sent stays sent. If the third of five fails, two have left and the rest wait for you.
- **A site named to be asked at once is a hole in "nothing leaves", dug on purpose.** The agent's questions to its model leave at once,
  before anyone has reviewed them, and an undo of a branch does not take them back — the model has already read them. The audit names
  every one and where it went, and the model's key stays in the gateway, so the machine never has it. But what the agent said, the model
  has heard, whatever you undo. Name only sites that can be trusted with what the agent may ever think.
- **A receiver's "no" blocks everything behind it** until you say `undo pass`, unless the program has already heard it.
- "Could have heard" is more than "heard". We follow machines, not thoughts: whoever a mistaken machine has answered since goes back too, also if it was about something else. And machines hear each other only over HTTPS through the gateway.
- What an agent writes to its own model has left, also from a history that is undone. The model's company can read it. We refuse a question to Claude, `POST /v1/messages`, that asks Anthropic to [act for the agent](docs/18-security.md#the-hole-for-an-agents-model), such as to open a page.
- Only what goes through the gateway is held. That is HTTP and HTTPS, not a mail server or a database outside the machine.
- Each guess is a save, and our storage pool of 60 GiB has room for about 150. Longer work needs a larger one. `undo clean` reclaims obsolete histories and abandoned captures with expired tickets. Active histories still need storage.
- Real AI models have done four jobs only, all ours: this shop, in five runs, [three refunds](docs/16-numbers.md#the-memory-of-an-ai-agent-goes-back), in twelve, [a job with traps](docs/16-numbers.md#a-job-with-traps), in thirteen, and [the shop with four machines](docs/agent-damage.md), in two. The [ten runs](docs/bench/15-a-person-picks-ten-times.json) of that one had our stand-in for the model. That says little of how they do elsewhere.
- The person who says no in our tests is a script that knows the truth. What a careless person lets through leaves.

[The full list](docs/13-attack.md#what-we-still-cannot-promise).

## What is new

Everything here was made during the hackathon, from 22 December 2026.

See the [comparison with prior work on distributed recovery](docs/19-a-belief-that-spread.md#prior-art). The parts are older ideas. Holding a machine's output until it is saved is from [Remus](https://www.usenix.org/legacy/event/nsdi08/tech/full_papers/cully/cully_html/index.html) (2008), and running ahead on a guess from [Speculator](https://web.eecs.umich.edu/~pmchen/papers/nightingale05.pdf) (2005). [Cordon](https://arxiv.org/abs/2606.17573) and [AaOS](https://arxiv.org/abs/2612.14107) give agents an outbox, and [Atomix](https://arxiv.org/abs/2602.14849) releases only the effects of the branch that won. Our part is to join these at the edge of a whole running machine, memory included, and to attack the join until it holds.

## Read more

[A real AI did damage, and it was undone](docs/agent-damage.md) · [Guess and rewind](docs/15-guess-and-rewind.md) · [A mistake that has spread](docs/19-a-belief-that-spread.md) · [The replay oracle](docs/22-replay-oracle.md) · [The four papers this stands on](docs/21-papers.md) · [Ordinary programs](docs/14-ordinary-programs.md) · [The spec](docs/11-project-spec.md) · [How we attacked the idea](docs/13-attack.md) · [Numbers](docs/16-numbers.md) · [Security](docs/18-security.md) · [The seven holes, and which are closed](docs/18-security.md#the-seven-holes-and-which-are-closed) · [Contributing](CONTRIBUTING.md)
[A real AI did damage, and it was undone](docs/agent-damage.md) · [Guess and rewind](docs/15-guess-and-rewind.md) · [A mistake that has spread](docs/19-a-belief-that-spread.md) · [For boxd: what would make this faster and safer](docs/22-for-boxd.md) · [The four papers this stands on](docs/21-papers.md) · [Ordinary programs](docs/14-ordinary-programs.md) · [The spec](docs/11-project-spec.md) · [How we attacked the idea](docs/13-attack.md) · [Numbers](docs/16-numbers.md) · [Security](docs/18-security.md) · [The seven holes, and which are closed](docs/18-security.md#the-seven-holes-and-which-are-closed) · [Contributing](CONTRIBUTING.md)
