# 11 — Project spec: Undo for AI agents

Status: core built and tested; see [PLAN.md](../PLAN.md) for what is left. This replaces the first spec, after
[the attack](13-attack.md). The first one is in git history.

## In one sentence

> An agent works in a virtax machine and nothing it asks of the outside world leaves until a person commits it; undo puts
> the machine back, memory included, and discards everything it asked for since.

For the judges: *virtax can rewind a machine, but not what it told the world. We make a point and the outside world agree,
and we kill it at every step to try to prove otherwise.*

## The promise

1. Nothing leaves that was not committed, and a commit releases exactly what was reviewed.
2. An effect discarded by an undo never leaves. One that already left is named by the undo.
3. At most one branch is committed at a time. Only an undo, which names what has left, can give up a committed one.
4. The effects before a checkpoint are exactly those the machine remembers there: none missing, none extra.
5. After a crash anywhere, 1 to 4 still hold. An effect whose fate cannot be known is called `unknown`, not guessed.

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
the same effect.

**An undo:** one ledger event fences the old machine and discards what it held → start a new machine from the point, with
egress closed, on a new network → bind it to the checkpoint → remove the old one. Killed anywhere, run again.

**A commit** releases one checkpoint's effects in order and gives up every branch that parted before it. After it, no
branch can start from an earlier checkpoint; only an undo, which says what has left, goes back past a commit. A refused
effect stops the ones after it until a person lets them pass.

## What an agent sees

Plain HTTP at `10.64.255.200`, and nothing else:

| Request | Answer |
|---|---|
| `POST /effects/NAME`, JSON, with an `Idempotency-Key` | `202 {"status":"held","effect_id":"eff_7"}` |
| `GET /effects` | its own effects and their states |
| anything while a checkpoint is taken | `503`, ask again |
| too much: 10,000 effects or 16 Mi characters over the agent's whole history | `429 too-much` |
| the same request as one that left before an undo | `409 already-left`; with `Undo-Repeat: yes` it is held and marked for the reviewer |

Credentials for receivers live in the gateway. The agent never has them.

## Out of scope

Holding HTTPS from unmodified tools, SQL or SMTP; several workers; a dashboard; lessons after an undo; a live model in the demo.
An agent that calls a model needs a route that passes through at once: open, see the plan.

## The demo (three minutes, all scripted)

1. **0:00** An agent's order service has orders that exist only in memory. The agent asks for three payments, then wrecks the machine. `undo back`: the orders are there again, and the payment server's own log is still empty.
2. **0:35** `undo ls`: held, discarded. A direct connection out of the machine fails.
3. **1:00** Kill the gateway and the undo command half-way. Run it again. Nothing is lost or doubled.
4. **1:40** Three forks try three repairs. One is right. Commit it: only its payments reach the server.
5. **2:20** Undo past a payment that has left: undo says so, and when the rewound agent pays again it is refused.
6. **2:40** The test run on a fresh machine, and what we do not promise.
