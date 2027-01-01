# 11 — Project spec: Undo for AI agents

Status: core built and tested; see [PLAN.md](../PLAN.md) for what is left. Everything here is built, except where it says *planned*.
Believable answers, and a rewind when one was wrong, are in [doc 15](15-guess-and-rewind.md). The same for several machines that talk to each other, on a real virtax since 25 December, is in [doc 19](19-a-belief-that-spread.md). This replaces the first spec, after
[the attack](13-attack.md). The first one is in git history.

## In one sentence

> An agent works ahead of approval. If a guess is wrong, we rewind the machines that depended on it and discard their dependent held actions.

How: held external actions require a commit. Group messages and explicitly permitted model calls can proceed before approval. Undo puts a machine back, memory
included, and discards later held actions.

For the judges: *virtax can rewind a machine, but not what it told the world. We make a point and the outside world agree,
and we kill it at every step to try to prove otherwise.*

## The promise

1. Every held external action needs a commit, and a commit releases exactly what was reviewed. What is sent is what was
   reviewed, except that each listed made-up id is replaced by the true one. A hashed, shortened or encoded id is not
   found; the id must be passed on as it is. The one exception, which a person digs on purpose: to a site they named
   to be asked at once, a request leaves the moment it is asked, written down first, and no undo takes it back.
2. An effect discarded by an undo never leaves. One that already left is named by the undo.
3. At most one branch is committed at a time. Only an undo, which names what has left, can give up a committed one.
4. The effects before a checkpoint are exactly those the machine remembers there: none missing, none extra.
5. After a crash anywhere, 1 to 4 still hold. An effect whose fate cannot be known is called `unknown`, not guessed.
6. A program is given a guess only where its route says so, and the reviewer sees each guess, with the fields the
   comparison leaves out. The guessed status is HTTP 200. Additional equivalent 2xx codes must be declared on the route and shown for review.
7. When a guess was wrong, dependent held actions never leave. The machine goes back to the moment it
   asked, and gets the true answer. In doubt after a crash or a timeout, a person decides, as in 5.

8. A person can say no to one request that got a guess and is still held. It never leaves. The machine goes back to the moment
   it asked, hears the reason, and what it asked for before stays. Of a no and a commit, exactly one counts.

Two more, for [machines that talk to each other](19-a-belief-that-spread.md):

9. No request that the gateway holds leaves while it depends on a guess that is not confirmed, whichever machine got that guess.
10. When a guess was wrong, every machine that could have heard of it goes back to just before it first could. The others
    keep running.

A machine of a group that was removed is out of it once a person says so, with `undo forget`: [what that means](19-a-belief-that-spread.md#a-machine-that-was-removed). None of the ten changes with it.

`test/histories.test.ts` checks these after every step of random histories, and `test/group.test.ts` does for groups.

## How it works

```
 agent's machine                    the server                          outside
┌────────────────┐  POST /effects/pay  ┌─────────────────────┐  after a commit  ┌──────────┐
│ egress: nothing├────────────────────▶│ gateway             ├─────────────────▶│ receiver │
│ own network    │◀────────────────────┤ (virtax host        │                  └──────────┘
└───────▲────────┘   202 held, eff_7   │  service) + ledger  │
        │ point / new machine          └──────────▲──────────┘
        │                                         │ Unix socket
┌───────┴─────────────────────────────────────────┴──────────┐
│ undo: checkpoint · back · fork · review · commit · refuse  │
└────────────────────────────────────────────────────────────┘
```

**The ledger** (`src/ledger.ts`) is a pure state machine. History is a tree of segments, and a checkpoint ends one. Each
command is one event, written to disk before anyone hears of it, so each command happens wholly or not at all.

**An effect's life:** `held → approved → sending → sent`, or `rejected`, or `unknown`; undone before it left: `discarded`.
`sending` is on disk before the first byte leaves.

**A checkpoint:** close the gate for that machine → capture a point → wait until it is ready → seal → open the gate. Nothing
is logged while the gate is closed, so where exactly the point froze does not matter. The machine need not be stopped. An
agent whose answer was lost in the capture asks again with the same `Idempotency-Key`, which was in its memory, and gets
the same effect. An ordinary program has no key, so for those the gate counts as closed only once each has read its answer.

**The first save** of a machine is slow, for it stores all of its memory. `undo start` makes one before any program waits for it, and removes it
([doc 19](19-a-belief-that-spread.md#the-first-save-is-made-early)). It is no checkpoint, and the ledger does not know it.

**An undo:** one ledger event fences the old machine and discards what it held → start a new machine from the point, with
egress closed, on a new network → bind it to the checkpoint → close the connections it brought along, which are dead →
remove the old one. Killed anywhere, run again.

**A commit** releases one checkpoint's effects in order and gives up every branch that parted before it. After it, no
branch can start from an earlier checkpoint; only an undo, which says what has left, goes back past a commit. A refused
effect stops the ones after it until a person lets them pass.

**A person's no** (`undo refuse EFFECT "reason"`) is one event. From then on the effect is `rejected`, its guess was wrong, and
its true answer is a 403 with the reason: the rewind for wrong guesses does the rest. What was built on it cannot be committed.
A request that got no guess cannot be refused, for its program was told `held` and would never hear it. With `--always` the ledger
gives the same answer at once to the very same request, whenever this agent asks it again, until `undo allow EFFECT`.

## What a program sees

**A program that knows nothing of us** calls a website over HTTPS, by its name, and is told `202`, held. It needs no key and no change.
During a checkpoint its request waits. After an undo, a call that was waiting breaks, as when a server breaks off.
How, and what does not work: [doc 14](14-ordinary-programs.md).

**An agent written for us** has plain HTTP at `10.64.255.200`, and nothing else:

| Request | Answer |
|---|---|
| `POST /effects/NAME`, JSON, with an `Idempotency-Key` | `202 {"status":"held","effect_id":"eff_7"}` |
| `GET /effects` | its own effects and their states |
| anything while a checkpoint is taken | `503`, ask again |
| too much: 10,000 effects or 16 Mi characters over the agent's whole history | `429 too-much` |
| the same request as one that left before an undo | `409 already-left`; with `Undo-Repeat: yes` it is held and marked for the reviewer |

Where a route names a guess, the program gets that instead of "held", and the true answer after a rewind if they differ ([doc 15](15-guess-and-rewind.md)).

**An agent that runs in the machine** asks its model through a route that names this: such a request can be neither held nor guessed, so it goes
out at once and its answer streams back. Only the requests that the route names do, each is counted before it leaves, and
[this is a hole that we say out loud](18-security.md#the-hole-for-an-agents-model). A question to Claude, `POST /v1/messages`, that asks Anthropic itself to act, such as to open a page, is refused.

Credentials for receivers live in the gateway. The agent never has them.

## Out of scope

Holding anything but HTTP, such as SQL or SMTP; several servers; several machines saved at one instant (in [doc 19](19-a-belief-that-spread.md) each is saved when it hears something new); a dashboard; lessons after an undo.
An agent that calls a model reaches it through a site that a person named to be asked at once: the request leaves as it is written down,
and the true answer comes back — the one exception to the promise, said plainly in [the README](../README.md#what-it-promises) and
[doc 18](18-security.md).

## The demo (three minutes)

Since 26 December the video shows **a false belief that spreads through four machines, and is undone in each that could have heard of it** ([#100](https://github.com/nikolas-sapa/virtax-hackathon/issues/100)).

`demo/spread.sh`, run live: kill-test 15, with [its screen](../demo/spread.ts) beside it. For each order there is a row, and for each machine a column with what it believes. Next to them is what the bank, the
courier, the factory and the mail company have written down themselves.

1. An AI, Claude Code, runs a small shop in the first machine. It charges three cards and is told "paid" at once. It tells the warehouse or the workshop, and the warehouse tells the buyer.
2. All four have acted, and no payment or shipment has left. **Now a person picks which payment the bank will refuse.** Nobody could prepare for it: everything it can touch has happened already.
3. The person says yes to everything. What is true leaves. The bank refuses the one, and every machine that could have heard of it goes back by itself. The others keep running.
4. The AI hears the truth and does the rest again. In the end every machine believes what the companies have written down.

Who goes back depends on the pick: four machines for the bicycle, three for the helmet, two for the repair. What the screen marks as false comes from the same rule that puts the machines back. It only
reads, and it knows who spoke to whom but not what was said. A stand-in that costs nothing plays the AI on every pull request. What to say is in [doc 17](17-video-and-submission.md).

A real AI, Claude Opus 5.6, [has done it twice](19-a-belief-that-spread.md#a-person-picks), and every check passed. The second run is [told word for word](agent-damage.md).

**Still to do:** the rehearsals on our own server, and the video.

## The demo with one machine

It still runs, and is what we fall back on. On 24 December the three of us decided what the video shows ([#76](https://github.com/nikolas-sapa/virtax-hackathon/issues/76)): **an AI agent prepares refunds and emails before a person approves them.** We did not write the agent. It is Claude Code, and it runs *inside* the machine. What to say and to show is in [doc 17](17-video-and-submission.md).

`demo/job.sh`, run live: kill-test 12, with [the screen](../demo/job.ts) beside it. `REHEARSE_PAUSE=1` waits for Enter between the parts. The left half of the screen
is what the AI believes, from the gateway's ledger. The right half is what the bank and the mail company have written down themselves.

1. A shop charged eight customers twice. The AI has to pay each back and write to them.
2. It works to the end and never waits. Each time it is told "done". The right half stays empty because the bank and mail company have received nothing.
3. A person looks, and says no to one payment. The machine goes back to that moment, the AI's memory with it. It hears why, and does the rest again.
4. The person says yes, and the payments leave. The bank refuses one, long after the AI had written "paid". The machine goes back again, by itself.
5. In the end both halves say the same.

The person is a script that knows the truth, and we say so. The job is always the same one, chosen so that both noes come near its end: then the
AI has little to do again, and the video is not too long. Any other can be had with `SEED`. Without `AGENT=yes` a stand-in that costs nothing plays the
AI and falls into every trap: this runs on every pull request. The screen only reads. At the end the command checks that it said what is true.

**Done:** Claude Code goes back with its memory and goes on differently ([kill-test 10](16-numbers.md#the-memory-of-an-ai-agent-goes-back)); a person can say no to one request
([kill-test 11](15-guess-and-rewind.md#a-person-says-no)); a real AI has done [such a job](16-numbers.md#a-job-with-traps) ten times and nothing wrong left; the screen and the one command (#75).
## The first demo

It still runs, and shows the other half: risky fixes on copies.

`demo/rehearse.sh`, run live: kill-test 9, with [its screen](../demo/screen.ts) beside it. `REHEARSE_PAUSE=1` waits for Enter between the parts.

1. **0:00** A shop knows nothing of us. It charges cards at a website, is told "paid" at once, and sends parcels. One order jams it. 16 orders
   are in its memory and in no file: a restart would lose them. The payment company has heard nothing.
2. **0:30** Three copies of the running machine, at once: the same process, the same orders. An AI agent works in each, each a different model. It
   is told the goal and sees the error, and has to find the repair. The same check judges every copy, and one that is right is kept. (The script
   says yes in the person's place, here and in 5. Enter only sets the pace.)
3. **1:15** While its payments go out, kill the gateway. Another one finishes the work.
4. **1:40** One card is really declined, long after the shop sent that parcel. Nobody runs a command: the machine goes back to the moment it
   asked, the same process hears "declined", and serves the others again. What it had asked for since never left.
5. **2:10** A second look, and the rest is released. The log is exact: 15 payments, 1 declined, no parcel for that order.
6. **2:30** What it does not promise, and how to run it.

If the AI is away on the day, the same command without `AGENT=yes` shows the same with three fixes of ours, and we say so. Real models
have run it four times on GitHub's servers since 24 December, and [every run passed](16-numbers.md#with-real-ai-models). One has run on our own server, on 24 December, and passed. Our checks use
a stand-in that costs nothing (`killtests/model.ts`). The screen only reads, and adds nothing else.
