# Plan of Record

Who does what, by when, and what "done" means. Background: [GOAL](GOAL.md) · [spec](docs/11-project-spec.md) · [why it changed](docs/13-attack.md)

**Proposed on 22 December after the attack; the team confirms it at the next sync.** The numbers are the GitHub issues.

Working days: 23, 27, 28, 29, 30 December. The 24th to 26th and the 31st to the 1st are free, and stay free.

**Roles:** 🟦 Platform (virtax, server, bench) · 🟩 Agent layer (the scripted agent, the forks demo, tests) · 🟨 Surface (README, video, Discord)

## Done

| Issue | What | Evidence |
|---|---|---|
| #2 | Virtax installs and forks a running machine | `docs/bench/01-platform.json` |
| #3 | A session held only in memory survives an undo | `docs/bench/02-session.json` |
| #4 | What survives next to boxd's own product | [doc 13](docs/13-attack.md) |
| #11, #12 | Checkpoints with labels, `undo` command with honest timings | `src/`, `npm test` |
| new | Ledger, gateway, crash tests, the live test, CI | `test/`, `killtests/03-outbox.sh` |

## 23 December

| Issue | Task | Who | Done when |
|---|---|---|---|
| #6 | **All three join the Discord, star the repo, register the team** | all | Screenshot in the issue |
| #1 | A server of our own: GCP, Intel N2, **Ubuntu 26.04**, nested virtualization | 🟦 | `infra/up.sh` and all kill-tests pass on it |
| #7 | Ask in the Discord: does restoring reset the 64-layer limit? How often may one capture? | 🟨 | Answers in the issue |
| – | Read the spec and the code; agree on the cuts below | all | Said in the issue |

## 27 to 28 December

| Issue | Task | Who | Done when |
|---|---|---|---|
| #14 | The three-forks scenario: orders only in memory, three repairs, one is right, its payments alone leave | 🟩 | Runs on a runner, checked by the receiver's log |
| #8 | The scripted agent and its order service, in an image | 🟩 | Used by the scenario above |
| – | Checkpoint pruning, and a clear refusal near 64 layers | 🟦 | A test takes 100 checkpoints in a row |
| – | A pass-through route for the agent's own model calls, logged | 🟦 | A test; the spec says what it leaks |
| #19 | The demo script, from the spec | 🟨 | Five clean runs in a row |

## 29 to 30 December

| Issue | Task | Who | Done when |
|---|---|---|---|
| #18 | **Freeze, 29 December 18:00.** Fixes only after this | all | |
| #16 | Every number in the README from one command, on two days, on our server | 🟦 | JSON in `docs/bench/` |
| #21 | README final | 🟨 | A stranger runs it |
| #20 | Video, three minutes or less | 🟨 | Uploaded |
| #23 | Fresh clone, README only, on a clean server | 🟩 | Works |
| #24 | **Submit on 30 December, in the evening** | all | Confirmation screenshot |

On 2 January, #25: resubmit only if it is strictly better. The deadline is 23:59 CET, **00:59 on the 3rd in Athens**.

## Cut, unless the team disagrees

| Issue | Why |
|---|---|
| #5, #15 lessons after an undo | A lookup table; nothing in it is hard or uses virtax |
| #13 revoking the agent's network rules and secrets | An agent cannot make any; it would be staged |
| #17 dashboard | Presentation is not judged |
| #9 reattaching a terminal, #10 the old skeleton | The live test covers undo; tmux works by hand |

## If we fall behind

1. Drop the pass-through route. 2. Drop pruning, state the limit. 3. Drop the three forks; show undo, the kills and the repeat refusal.

Never drop: the live test green, the README, the video, submitting on the 30th.
