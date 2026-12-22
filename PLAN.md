# Plan of Record

Who does what, by when, and what "done" means. Background: [GOAL](GOAL.md) · [spec](docs/11-project-spec.md) · [why it changed](docs/13-attack.md)

**Proposed on 22 December; the team confirms it at the next sync.** The numbers are the GitHub issues. The overview is #34.

**The next big step is guess and rewind** ([doc 15](docs/15-guess-and-rewind.md)). It starts with an experiment. If that fails, the three-copies demo,
which works today, is our entry.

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
| new | Ledger, gateway, crash tests, the live test, CI | `test/`, `killtests/03-outbox.sh` |

## 23 December

| Issue | Task | Who | Done when |
|---|---|---|---|
| #6 | **All three join the Discord, star the repo, register the team** | all | Screenshot in the issue |
| #1 | A server of our own: GCP, Intel N2, **Ubuntu 26.04**, nested virtualization | 🟦 | `infra/up.sh` and all kill-tests pass on it |
| #35 | **The experiment: a rewound program gets the true answer and notices nothing** | 🟦 | Ten times out of ten on a real virtax. Decided by 27 December, noon |
| #7 | Ask in the Discord: does restoring reset the 64-layer limit? How often may one capture? | 🟨 | Answers in the issue |
| – | Read the spec and the code; agree on the cuts below | all | Said in the issue |

## 27 to 28 December

| Issue | Task | Who | Done when |
|---|---|---|---|
| #29 | Remove old checkpoints, and a clear refusal near 64 layers. **Guess and rewind needs this** | 🟦 | A test takes 100 checkpoints in a row |
| #36 | If #35 worked: the relay, and saving a machine while a program waits | 🟦 | Kill-tests 3 to 5 still pass |
| #37 | If #35 worked: answer with a guess, compare, rewind when it was wrong | 🟦 | Promises 6 and 7 in the random histories, each with a planted fault |
| #38 | If #35 worked: made-up ids become the true ones | 🟩 | A later request uses an earlier payment's id |
| #8 | A real agent writes the fixes itself, given only the shop's status and `demo/live.ts` | 🟩 | One of its fixes is kept, chosen by the same check |
| #31 | One read-only screen: three copies and the payment log | 🟨 | Shows the ledger and the log, and nothing of its own |
| #30 | A route that lets reading, or the agent's own model calls, pass at once, logged | 🟦 | A test; the spec says what it leaks |
| #32 | README in simpler words, with a picture | 🟨 | Someone who has not seen the code follows it |
| #19 | The demo script, from the spec, with a declined card if #37 is done | 🟨 | Five clean runs in a row |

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
| #17 dashboard | Presentation is not judged. One small read-only screen for the video instead |
| #9 reattaching a terminal, #10 the old skeleton | The live test covers undo; tmux works by hand |

## If we fall behind

1. Drop the pass-through route. 2. Drop made-up ids (#38): only answers without ids are guessed. 3. Drop guess and rewind; today's demo stays, and
the README calls it future work. 4. Drop pruning, state the limit. 5. Drop the real agent; the scripted fixes stay, and we say so. 6. Drop the screen; record the terminal.

Nothing of guess and rewind is merged while it breaks a test that passes today.

Never drop: the live test green, the README, the video, submitting on the 30th.
