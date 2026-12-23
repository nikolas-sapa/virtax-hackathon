# 11 — Project spec: Undo for AI agents

Status: core built and tested; see [PLAN.md](../PLAN.md) for what is left. Everything here is built, except where it says *planned*.
Believable answers, and a rewind when one was wrong, are in [doc 15](15-guess-and-rewind.md). This replaces the first spec, after
[the attack](13-attack.md). The first one is in git history.

## In one sentence

> An agent tries risky fixes on copies of a live virtax machine; we keep the one that worked, and the others never happened,
> inside the machine or outside it.

How: nothing a machine asks of the outside world leaves until a person commits it. Undo puts a machine back, memory
included, and discards everything it asked for since.

For the judges: *virtax can rewind a machine, but not what it told the world. We make a point and the outside world agree,
and we kill it at every step to try to prove otherwise.*

## The promise

1. Nothing leaves that was not committed, and a commit releases exactly what was reviewed. What is sent is what was
   reviewed, except that each listed made-up id is replaced by the true one. A hashed, shortened or encoded id is not
   found; the id must be passed on as it is.
2. An effect discarded by an undo never leaves. One that already left is named by the undo.
3. At most one branch is committed at a time. Only an undo, which names what has left, can give up a committed one.
4. The effects before a checkpoint are exactly those the machine remembers there: none missing, none extra.
5. After a crash anywhere, 1 to 4 still hold. An effect whose fate cannot be known is called `unknown`, not guessed.
6. A program is given a guess only where its route says so, and the reviewer sees each guess, with the fields the
   comparison leaves out.
7. When a guess was wrong, nothing that was asked for after the save leaves. The machine goes back to the moment it
   asked, and gets the true answer. In doubt after a crash or a timeout, a person decides, as in 5.

`test/histories.test.ts` checks these after every step of random histories.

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
│ undo: checkpoint · back · fork · review · commit           │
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

**An undo:** one ledger event fences the old machine and discards what it held → start a new machine from the point, with
egress closed, on a new network → bind it to the checkpoint → close the connections it brought along, which are dead →
remove the old one. Killed anywhere, run again.

**A commit** releases one checkpoint's effects in order and gives up every branch that parted before it. After it, no
branch can start from an earlier checkpoint; only an undo, which says what has left, goes back past a commit. A refused
effect stops the ones after it until a person lets them pass.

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

Credentials for receivers live in the gateway. The agent never has them.

## Out of scope

Holding anything but HTTP, such as SQL or SMTP; several workers; several machines saved at one instant; a dashboard; lessons after an undo.
An agent that calls a model needs a route that passes through at once: open, see the plan.

## The demo (three minutes)

`killtests/04-three-copies.sh`, run live, with the payment company's log on screen all the time.

1. **0:00** A shop is jammed by one order. 37 orders are in its memory and in no file. A restart would lose them.
2. **0:25** Three copies of the running machine, at once: the same process, the same orders.
3. **0:45** Another fix in each. One forgets everyone, one would charge people twice, one is right. The log is still empty.
4. **1:20** Keep the right one. While its payments go out, kill the gateway. The log goes from 0 to exactly 37.
5. **2:00** An agent that never stops asking, undone 12 times and killed 9 times: every step once, in order.
6. **2:30** What it does not promise, and how to run it.

Guess and rewind is our entry, so step 5 becomes a card that is really declined after the commit: the machine goes back to that
moment by itself, as in kill-test 9, and the shop deals with it ([doc 15](15-guess-and-rewind.md#the-demo-we-want)).

The fixes are scripted for now, and we say so. A small read-only screen may replace the terminal; it adds nothing else.
