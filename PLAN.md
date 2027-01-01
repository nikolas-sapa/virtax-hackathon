# Plan of Record

Who does what, by when, and what "done" means. Background: [GOAL](GOAL.md) · [spec](docs/11-project-spec.md) · [why it changed](docs/13-attack.md)

**Proposed on 22 December; the team confirms it at the next sync.** The numbers are the GitHub issues. The overview is #34.

**Guess and rewind is our entry**: the team decided it on 23 December, and it is on `main` ([doc 15](docs/15-guess-and-rewind.md)).

**The raised target, 25 December:** one mistake is undone in every machine that could have heard it ([doc 19](docs/19-a-belief-that-spread.md), [#94](https://github.com/nikolas-sapa/virtax-hackathon/issues/94)). Fanis proposes it, and the pull request
that brought this line is where the team says yes or no. What is on `main` stays our entry until it passes.

Working days: 23, 27, 28, 29, 30 December. The 24th to 26th and the 31st to the 1st are free, and stay free.

**Roles:** 🟦 Platform (virtax, server, bench) · 🟩 Agent layer (the scripted agent, the forks demo, tests) · 🟨 Surface (README, video, Discord)

## Done

| Issue | What | Evidence |
|---|---|---|
| #2 | Virtax installs and forks a running machine | `docs/bench/01-platform.json` |
| #3 | A session held only in memory survives an undo | `docs/bench/02-session.json` |
| #4 | What survives next to boxd's own product | [doc 13](docs/13-attack.md) |
| #11, #12 | Checkpoints with labels, `undo` command with honest timings | `src/`, `npm test` |
| #14 | Three copies of a jammed shop, one is kept, on a real virtax | `docs/bench/04-three-copies.json` |
| #28 | Ordinary programs (curl, wget, Python, Node) held without changing them | `docs/bench/05-normal-programs.json`, [doc 14](docs/14-ordinary-programs.md) |
| #35 to #38 | Guess and rewind: a declined card, noticed by a shop that was never changed, with nobody running a command | `docs/bench/09-declined-ten-times.json`, [doc 15](docs/15-guess-and-rewind.md) |
| new | Ledger, gateway, crash tests, the live test, CI | `test/`, `killtests/03-outbox.sh` |

## 23 December

| Issue | Task | Who | Done when |
|---|---|---|---|
| #6 | **All three join the Discord, star the repo, register the team** | all | Screenshot in the issue |
| #1 | A server of our own: GCP, Intel N2, **Ubuntu 26.04** (`ubuntu-2604-lts-amd64`), nested virtualization, **100 GB of disk**: 60 for the pool, and 20 that virtax keeps free | 🟦 | `infra/up.sh` and all kill-tests pass on it |
| #7 | Ask in the Discord: save number 64 of a machine never ends, also after the old ones were removed. Is there a way around it? | 🟨 | Answers in the issue |
| – | Read the spec and the code; agree on the cuts below | all | Said in the issue |

## The raised target: one mistake, many machines

In this order. The gates are hard: one missed means that we stop, and submit what is on `main`. Until the server is needed, nobody has to give up a free day but Fanis, who builds it.

| Issue | Task | Who | Done when |
|---|---|---|---|
| #95 | The rules | 🟦 Fanis | **Done on 25 December.** Random histories of several machines pass, and eight faults put in on purpose are noticed |
| #96 | Messages between machines | 🟦 Fanis | **Done on 25 December.** Nothing lost and nothing twice, with the gateway killed at each step |
| #97 | Several machines go back together | 🟦 Fanis | **Done on 25 December,** on one computer without virtax. Also with the watcher killed at each step |
| #98 | On a real virtax | 🟦 Fanis | **Done on 25 December,** two days before its gate. Three machines go back, a fourth keeps counting, also with the gateway killed twice |
| #99 | Ten times, and the same mistake handled three ways | 🟦 Fanis | **Done on 26 December.** Ten of ten, [with the numbers](docs/19-a-belief-that-spread.md#the-same-mistake-in-three-ways) |
| #100 | The demo, where the person picks live | 🟦 Fanis | **Built on 26 December,** three days before the freeze: `demo/spread.sh`. Left: one run with a real AI, and somebody who does not program watches it and says what happened |
| #104 | Read the four closest papers | open | Before the video |

Now that #98 passes: #101 faster saves (the first one is made early since 26 December: 5.0 s for three orders, not 6.7), #70 one command to install it, #102 a list for the people who make virtax. What is not ready by the freeze on 29 December, 18:00, is left out.
We could go on after it and hand in again until 2 January, but **only if all three of us agree in #18**.

## 27 to 28 December

| Issue | Task | Who | Done when |
|---|---|---|---|
| #29 | Remove what histories that are over still keep in the pool. Up to virtax 0.1.19 a machine could be saved 63 times, and removing old saves did not help. 0.1.20 has no such limit | 🟦 | The pool is no fuller after ten undos than after one |
| #8 | A real agent writes the fixes itself, given only the shop's status and `demo/live.ts`. Built, and tested with a stand-in. Left: run it with real models, which costs a little | 🟩 | `AGENT=yes demo/rehearse.sh` passes with real models, one of their fixes is kept |
| #31 | One read-only screen: three copies and the payment log | 🟨 | Shows the ledger and the log, and nothing of its own |
| #30 | A route that lets reading, or the agent's own model calls, pass at once, logged | 🟦 | A test; the spec says what it leaks |
| #32 | README in simpler words, with a picture. Written. Left: a stranger reads it | 🟨 | Someone who has not seen the code follows it |
| #19 | The demo from [the spec](docs/11-project-spec.md#the-first-demo): `demo/rehearse.sh`. Left: rehearse it on our own server | 🟨 | Five clean runs in a row |

## 29 to 30 December

| Issue | Task | Who | Done when |
|---|---|---|---|
| #18 | **Freeze, 29 December 18:00.** Fixes only after this | all | |
| #16 | Every number in the README from one command, on two days, on our server | 🟦 | JSON in `docs/bench/` |
| #21 | README final | 🟨 | A stranger runs it |
| #20 | Video, three minutes or less. [The script](docs/17-video-and-submission.md) is written | 🟨 | Uploaded |
| #23 | Fresh clone, README only, on a clean server | 🟩 | Works |
| #24 | **Submit on 30 December, in the evening** | all | Confirmation screenshot |

On 2 January, #25: resubmit only if it is strictly better. The deadline is 23:59 CET, **00:59 on the 3rd in Athens**.

## Cut, unless the team disagrees

| Issue | Why |
|---|---|
| #5, #15 lessons after an undo | A lookup table; nothing in it is hard or uses virtax |
| #13 revoking the agent's network rules and secrets | An agent cannot make any; it would be staged |
| #17 dashboard | Presentation is not judged. One small read-only screen for the video instead |
| #9 reattaching a terminal, #10 the old skeleton | The live test covers undo; tmux works by hand |

## If we fall behind

First the raised target goes: #101, #70 and #102, then all of #94. After that: 1. Drop the pass-through route. 2. Drop pruning, state the limit. 3. Drop the real agent; the scripted fixes stay, and we say so. 4. Drop the screen; record the terminal.

Never drop: the live test green, the README, the video, submitting on the 30th.
