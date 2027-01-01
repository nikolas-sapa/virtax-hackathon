# 19 — When a false belief has spread

**Planned on 25 December 2026, agreed on by the team that day, and it works on a real virtax since that night** ([kill-test 13](#on-a-real-virtax)). The parts: the rules, in
[`src/ledger.ts`](../src/ledger.ts), the messages, in [`src/group.ts`](../src/group.ts) and [`guest/relay.py`](../guest/relay.py), and the watcher that puts all of them back, in
[`src/watcher.ts`](../src/watcher.ts). One machine that goes back alone is in
[doc 15](15-guess-and-rewind.md). The work, and what is left of it, is in [#94](https://github.com/nikolas-sapa/virtax-hackathon/issues/94).

## The idea

Today a wrong guess puts back one machine. But machines talk to each other:

1. An AI pays a customer and is told "paid". That is our guess.
2. It tells the warehouse. The warehouse packs the parcel, and tells the bookkeeper.
3. The bank says no. Three machines now believe something false.

> **When a guess was wrong, every machine that could have heard of it goes back to just before it first could, by itself. The others keep running.**

It is like un-telling a rumour.

**Why not send the program an error?** Because others have acted on it by then. A program that nobody wrote for this has no way to un-hear what it was told.
A program with repair code of its own can do better with an error, and we say so.

**Why not put the whole group back?** Because that throws away the good work of all who never heard. In [our test](#the-same-mistake-in-three-ways) that was 15 seconds of its
work, and it grows with every second that the truth is late.

## How it works

1. **A machine has a name in the group,** such as `warehouse.internal`. Another calls it over HTTPS like any website. Its program is not changed.
2. **A message goes through the gateway,** which writes it down with the sender's segment and passes it on at once. It stays inside our world, so nobody has to approve it.
   A machine can reach only the gateway, so the relay in the receiver asks for messages, calls the program there, and brings back the reply.
3. **The past of a segment** is its own line, and the past of all it heard from. The ledger works it out, and stores nothing twice.
4. **A message or a reply that brings a new guess waits until the receiver is saved.** That it was given is written down in the same event as the save. One that brings
   nothing new needs no save. While a machine is being saved, nothing new of it is written down: no message, no reply and no request. And a program that waits for a reply does
   not hold up the save of its own machine, or a reply with a new guess could never be given.
5. **A message whose sender was undone is refused.**
6. **After a wrong guess, or a person's no,** every segment that came after it falls: on the asker's own line, and on the line of each machine that heard from a fallen one.
   Each machine goes back to the save before its first fallen segment, all at the same time. The ledger is asked again at every look, so a crash needs nothing special.
   Nobody settles it by telling the one machine that asked the truth where it stands, for others may have heard it by then. It goes back first, and is told then.
7. **No request that the gateway holds leaves until a person has committed it, and every guess in its past is confirmed,** on whatever machine that was.
8. **What still has to be given follows from the ledger,** never from the sender. The relay says which messages it has, and the gateway gives the missing ones again.
9. **In a group nobody forks a machine, and nobody undoes one by hand** to an old checkpoint. A person's no to a guess stays.

## What a person does

`undo review --group` shows the last save of every machine at once: what each asks for, and which guess of which other machine that still waits for. It ends with one line to type:

```
undo commit cp_4 eff_3 cp_12 eff_9
```

That is one yes for all of it. It is written down in one step before anything is sent, and all of it is refused if any part would release anything but what was shown.
The order does not matter: what is built on a guess leaves after that guess is confirmed. Something that a machine asked for after its last save is named, and has to be saved first.

### Which request was the mistake

When a person asks who let the belief out, `undo blame EFFECT` names it from the journal alone: the request's id, route and body, the machine that asked, the machines that were told of it, and what was undone because of it. It walks the ledger and adds nothing to it.

```
undo blame eff_2
```

### A machine that was removed

Somebody removes a machine of the group with `vx machine remove`. We still count it, for a machine that virtax does not show for a moment is not gone. So a person says it: `undo forget MACHINE`. It is refused
while virtax still has the machine. It is one step in the ledger, and from then on:

- **What it had not saved is given up.** Nobody could review it any more, so it is never sent.
- **What it had saved can still be sent.** The review shows it as "removed since then" until a person has said yes to it.
- **Its guesses still count.** If one was wrong, every other machine that could have heard of it goes back. What it had built on that guess itself never leaves.
- **Whoever waits for its answer gets a 502** that says so. It may have done what it was asked, so check before asking again.
- **Its name is free.** Another machine can be started under it, and hears nothing that was meant for the first one.
- **Its saves go** with the next `undo clean`.

The random histories remove machines at any moment, and [kill-test 13](../killtests/13-a-group.sh) does it once on a real virtax.

## Five ways it broke

We attacked the first version of these rules before writing any code. It broke in five ways. Each fault is
in the tests on purpose, and is noticed. A review of the code found a sixth: once the machine that
asked was told the truth, the others were forgotten, and the parcel left. The random histories now find that by themselves. Three more faults are in the tests: something written down during a save, only the machine that asked put back, and a machine that is copied.

| What broke | Now |
|---|---|
| A machine was saved, and before the message reached it another program in it spoke to a third machine. That one was not saved, and had nowhere to go back to | Rule 4: one event for both |
| The warehouse's booking could leave while the AI's guess was still open. Today's ledger looks only at a machine's own line | Rule 7 |
| The ledger said that a message was given, but the save fell before the program had it. After going back it was lost, and the sender waited for ever | Rule 8 |
| The sender's program had hung up. When the receiver went back, nobody asked again | Rule 8 |
| A person put one machine back by hand after the guess was confirmed. The others had no save to go to | Rule 9 |

## The new promises

Since kill-test 13 passed they are in [the spec](11-project-spec.md#the-promise).

- **9.** No request that the gateway holds leaves while it depends on a guess that is not confirmed, whichever machine got that guess.
- **10.** When a guess was wrong, every machine that could have heard of it goes back to just before it first could. The others keep running.

## What "could have heard" means, and the second book

Every machine that could have heard goes back. Today, "could have heard" is what the gateway's ledger says: the relay in each machine tells the gateway of every call that its program makes to another
machine of the group ([src/group.ts](../src/group.ts)), the ledger keeps it with the sender's segment, and the rewind set is worked out from that one book ([src/ledger.ts](../src/ledger.ts),
`groupToRewind`). One book, written and read by the same code. If a fault in that code lost an edge of the graph — a message written under the wrong segment, a machine put back whose debts were
forgotten — the rewind set computed from the same book would never know. The check that catches that has to read a second book, kept by other hands.

Virtax has a place for such a book. A **host service** runs beside the machines on the worker, and every machine reaches it at one address ([sources/virtax-docs-services.md:19](../sources/virtax-docs-services.md));
what it writes on the worker — in its `data` directory, where the worker names one, and beside its config where it
does not, as on the 0.1.21 we run — stays through restarts and upgrades, and is not any machine's disk or memory
([sources/virtax-docs-services.md:67](../sources/virtax-docs-services.md)).
And it is told by the platform itself who is calling: a machine's packets arrive with the machine's own address as their source, and the worker answers who that is
([sources/virtax-docs-services.md:83](../sources/virtax-docs-services.md)). A **guest service** would not do: it runs inside the machine
([sources/virtax-docs-services.md:19](../sources/virtax-docs-services.md)), and the directory where it keeps data is inside the machine too
([sources/virtax-docs-services.md:108](../sources/virtax-docs-services.md)) — a journal kept there is rewound with the machine, and could never check the rewind that took it back.

So the journal is a second host service, [src/journal.ts](../src/journal.ts), and the relay tells it, after the gateway has taken a message, whom the machine is talking to. It writes one line:
the machine that called, as the platform's `WhoIs` says it is; the name that machine gave itself when it joined, the same claim the gateway takes at `begin`; the name it called; the key of the call;
and when the journal heard of it. It never hears of the ledger, follows no undo, and takes nothing back: a record that can be undone is no second book.

**What this second book is worth, honestly:** the same relay tells both books, so a fault in the relay's telling would hide from both. What the journal catches is a fault in the gateway's book —
the ledger losing or misplacing an edge — which is the book the rewind set comes from. And a line whose telling never arrived is silence, not a gap that anyone notices: the journal can say
whom it heard of, never whom it did not.

**The check.** Kill-test 13 now asks the journal, over its address on the worker, and derives, from what it says alone and without the ledger, which machines could have heard of the shop since its orders began:
a contact is read both ways, and one from before that moment is not read at all. The machines it names must be the three that went back, and the counter, whose talk with the warehouse was
before all this, must not be among them. The platform's word for who called must be the machine that went back. The same check, at the size of a unit test, is in
[`test/contact-journal.test.ts`](../test/contact-journal.test.ts): two machines talk through the real gateway, and the journal's pairs of who-talked-to-whom must be the ledger's.

The journal plays no part in the rewind. It is a check on it, the way the fuzz's independent books are a check on the ledger: if the two books ever disagree, one of them is wrong, and the run says so.

## How we find out whether it is true

| Step | What must happen | Issue |
|---|---|---|
| The rules | Random histories of several machines with a crash possible at every step, and each of the five faults noticed. **Done on 1 January, on [a Mac](bench/runs/2027-01-01/manifest.md):** 72,000 histories of three and four machines, with 129,048 machines put back and 116,365 crashes, and no broken promise ([the result](bench/runs/2027-01-01/group-histories.json), again with `HISTORIES=18000 SEED=1000000 node --test test/group.test.ts`) | [#95](https://github.com/nikolas-sapa/virtax-hackathon/issues/95) |
| Messages | Two relays and one gateway on one computer, killed at each step: nothing lost, nothing twice. **Done on 25 December** ([`test/messages.test.ts`](../test/messages.test.ts)) | [#96](https://github.com/nikolas-sapa/virtax-hackathon/issues/96) |
| Going back | Three machines, with the watcher killed at each step that a kill can fall on, for each machine in turn, and with a gateway that is not there for a step, or whose answer is lost. **Done on 25 December,** against virtax's own in-memory control plane, which keeps no memory of a program ([`test/together.test.ts`](../test/together.test.ts)) | [#97](https://github.com/nikolas-sapa/virtax-hackathon/issues/97) |
| A real virtax | Three go back and a fourth keeps counting. The end is one that a run could have had in which everybody waited. **Done on 25 December** ([below](#on-a-real-virtax)) | [#98](https://github.com/nikolas-sapa/virtax-hackathon/issues/98) |
| Ten times | The same mistake handled three ways: an error, the whole group put back, and ours. **Done on 26 December,** ten of ten ([below](#the-same-mistake-in-three-ways)) | [#99](https://github.com/nikolas-sapa/virtax-hackathon/issues/99) |
| The demo | A person picks live which payment to refuse. **Done on 26 December** ([below](#a-person-picks)) | [#100](https://github.com/nikolas-sapa/virtax-hackathon/issues/100) |

Now that it works on a real virtax, we can go further: [faster saves](https://github.com/nikolas-sapa/virtax-hackathon/issues/101),
[one command to install it](https://github.com/nikolas-sapa/virtax-hackathon/issues/70), and [a short list for the people who make virtax](https://github.com/nikolas-sapa/virtax-hackathon/issues/102).

## On a real virtax

[Kill-test 13](../killtests/13-a-group.sh) runs four machines, each with [one ordinary Python program](../killtests/group) that knows nothing of us:

- **A shop** charges three cards, one after the other, and is told "paid" at once each time. The second card is really declined.
- **A warehouse** hears of each order from the shop, takes it from the shelf and asks a courier to come.
- **A bookkeeper** hears of it from the warehouse only.
- **A counter** asked the warehouse something before all this, and counts in its memory.

A person says yes to all of it with one line. We kill the gateway when the first payment has arrived, and again after the bank has said no. Nobody runs a command. The shop, the warehouse and
the bookkeeper go back, and the same processes go on with the truth. The counter keeps running: its longest pause was 59 ms.

**How it is judged:** the shop, the warehouse and the bookkeeper also run without us, where everybody waits for the true answers. In the end the three must remember the same in both, and the
bank and the courier must have written down the same. They do. Only the ids of the charges differ in the memories: a program keeps the one that we made up for a guess, all three the same one, and
the gateway puts the true one into all that leaves.

| [One run](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51853891825), on a GitHub server with virtax 0.1.21 | With the gateway killed twice | With nobody killed |
|---|---|---|
| Three orders through three machines, on guesses | 6.7 s | 5.8 s |
| Saves for that, and the median of one | 12 in the whole run, 208 ms | 12, 148 ms |
| From the bank's no until all three programs answered again | 4.3 s, with the start of a new gateway in it | 1.6 s |

This run was made before [the first save was made early](#the-first-save-is-made-early). The times until they answered again are a little too long: this version of the test asked one machine after the other. That is once each way. Ten runs with nobody killed are [below](#the-same-mistake-in-three-ways). [A run before it](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51851527202), with a less strict test, passed both ways too. In [the very first](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51849431618) one check failed: the test looked for unfinished undos ten seconds too early.
The numbers are in [`13-a-group.json`](bench/13-a-group.json) and [`13-a-group-calm.json`](bench/13-a-group-calm.json).

## The same mistake in three ways

[Kill-test 14](../killtests/14-three-ways.sh) takes the same four programs, the same three orders and the same refused card, and handles the refusal in three ways. In each of them a person waits 10 seconds
after the last order. The error comes then. In the other two the person says yes then, which takes some seconds more, and the bank says no. Ten runs, each on a GitHub server of its own with virtax 0.1.21, and all ten passed. The medians:

| | The shop gets an error | All four go back | **Those go back that could have heard** |
|---|---|---|---|
| Machines that still believe order 2 was paid | **2** | 0 | 0 |
| Parcels that left for the refused order | **1** | 0 | 0 |
| Work of the fourth machine that is lost | none | **15.2 s** (14.6 to 15.4) | none |
| From the bank's no until all programs answer again | they never stopped | 1.3 s (1.1 to 1.6) | 1.1 s (0.9 to 1.4) |

"None" is what we can measure: at most 0.05 s behind a machine that nobody disturbed. The 15.2 s are the 10 that we waited, and what it took to guess, to say yes and to go back. A person who needs
an hour would cost the fourth machine an hour.

**To be fair to the other two:**

- **The error does better than we do when every program has repair code of its own,** and what left can be called off. Then nothing is thrown away. Here the shop has such code, and corrects what it knows itself.
  The warehouse and the bookkeeper are ordinary programs, and have none.
- **We have no command that puts back everybody,** so we play it: the fourth machine asks the warehouse for news twice a second, and so our own rules put it back too. It goes back to about the last moment that would
  do. A group that is saved as a whole now and then goes back further, and loses more.
- **The more machines have heard, the smaller the difference.** If all four had, ours would put back all four.

**What it costs.** Three orders through three machines need 9 saves, and took 5.0 s (4.6 to 5.9). Without a save, and with a bank that answers in no time, the same three took 0.8 s. The nine saves took 2.4 s together
(1.0 to 2.7), by the watcher's log of [these runs](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51924894474).

All the numbers are in [`14-three-ways-ten-times.json`](bench/14-three-ways-ten-times.json). Again: `gh workflow run ten-times.yml -f only=14-three-ways`.

## The first save is made early

The first save of a machine stores all of its memory. Each one after it stores only what has changed, for virtax lets the machine go on in new layers. So `undo start` saves each machine once, waits until that is
stored, and removes it. The machine keeps what it shares with it. Nobody can go back to that save, and the ledger does not know it. If it fails, the machine starts all the same, and we say so.

| Medians of ten runs | [Without it](bench/14-three-ways-ten-times-without-the-early-save.json) | [With it](bench/14-three-ways-ten-times.json) |
|---|---|---|
| **Three orders on guesses, 9 saves** | 6.7 s (3.6 to 7.4) | **5.0 s** (4.6 to 5.9) |
| The first save for a guess in each machine | 1.09 s | 0.43 s |
| Each one after it | 0.17 s | 0.17 s |

On the same processors: with an EPYC 9V74 6.9 to 7.1 s became 4.9 to 5.4, with a Xeon 8573C 6.8 and 7.4 s became 5.5 to 5.9, and with an EPYC 9V45 6.1 and 6.2 s became 4.8. With an EPYC 7763, 4.8 s
became 4.6 and 4.7, which is hardly a gain. The fastest run of all, 3.6 s, was one without it, on the only server of another cloud.

**What we pay for it,** in medians of the same runs:

| | Without it | With it |
|---|---|---|
| Room in virtax's pool, for the 12 machines of a run and their saves | 9.9 GiB | 12.0 GiB: about 180 MiB more for each machine, also for one that never gets a guess |
| The same three orders without a save for a guess | 0.5 s (0.4 to 0.7) | 0.8 s (0.7 to 0.9) |
| From the bank's no until all three programs answer again | 0.9 s (0.7 to 1.3) | 1.1 s (0.9 to 1.4) |
| The same when all four go back | 1.2 s (0.9 to 1.6) | 1.3 s (1.1 to 1.6) |

`undo start` also takes longer, by about the time of that first save. We did not measure that by itself, and did not look into why a machine that was saved once is a little slower.

## A person picks

[Kill-test 15](../killtests/15-a-person-picks.sh) is the demo, `demo/spread.sh`. In the first machine Claude Code, which we did not write, runs a small shop. In three others are [ordinary Python programs](../killtests/pick).
The AI charges three cards and is told "paid" at once each time:

| Order | Who hears of it |
|---|---|
| 1, the last city bicycle | the shop tells the warehouse, and the warehouse tells the buyer, who orders another from the factory |
| 2, a helmet | the shop tells the warehouse |
| 3, a repair | the shop tells the workshop, which writes to the customer |

When all of it has happened, and the bank and courier have received nothing, a person picks the payment that the bank will refuse. Only the bank knows. Then a person says yes to everything.

| [One run](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51940648907), once each, on a GitHub server with virtax 0.1.21 | Went back by themselves | Kept running | From the bank's no until all ran again |
|---|---|---|---|
| The bicycle is refused | all four | nobody | 1.2 s |
| The helmet | shop, warehouse, workshop | buyer | 1.0 s |
| The repair | shop, workshop | warehouse, buyer | 0.7 s |

When the helmet is refused, the workshop goes back although the repair is really paid: it heard of it from an AI that believed something false. It is told again.

**How it is judged:** the same three programs also run without us, where everybody waits for the true answers. In the end they must remember the same, and the bank, the courier, the factory and the mail company must have
written down the same words, each parcel with the charge of its own order. They did, for each of the three. The bank was asked for the refused order once, and nobody else outside ever heard of it.

**A stand-in of ours answers in the place of the model here,** and costs nothing. Claude Code itself is the real one. With the stand-in the AI's part took 11 s, and in the same workflow
the one-command demo needed 25 s from when the four machines were ready to the end.

**A real model, Claude Opus 5.6, has done it twice.** First in [one run on a GitHub server](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51982633624) where the helmet was refused. Every check passed: three machines went back, the buyer
kept running, and the AI wrote down the refusal in the same conversation. Its part took 26 s, and about 49 s passed from its start to the end of the demo. From the bank's no until all ran again took 0.9 s. It cost 10 cents at most, as Claude Code
counts. The numbers are in [`15-a-person-picks-real-model.json`](bench/15-a-person-picks-real-model.json).
On 1 January it did it again, and [each command, each answer and its last words](agent-damage.md) are kept. Two runs say that it can work, not how often. Again: `gh workflow run real-ai.yml -f models=spread`.

**The screen** gets what is false from the rule that puts the machines back: it asks the ledger who would have to go if the picked payment were wrong. During that demo we recorded what it said, five times a second at most. The
machines that it had named were those that went back. In [the run before](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51938750357) that recording found a mistake: the screen said that a machine was back while it was still starting.
The numbers are in [`15-a-person-picks.json`](bench/15-a-person-picks.json).

## What it will not do

- **"Could have heard" is more than "heard".** We follow machines, not thoughts. Once the warehouse may believe something false, all whom it answers count too, also about something else. That is
  the price of not changing the programs.
- **Only HTTPS through the gateway.** The answer comes whole, 256 KiB at most: no streams and no WebSockets. Machines that share a network with an open connection to a database are not covered. Put the database in the same machine.
- **One server.** The ledger is a file on it.
- **Passwords between the machines are written down.** A program may ask another for a password or a cookie, as it would without us, so these are passed on, and kept in the
  ledger with the rest of the message, or it could not be given again after a crash. Only root on the server can read that file, and no command shows them.
- **A machine that is lost is not replaced by itself.** Only a rewind puts another in its place. A person says [that it is gone](#a-machine-that-was-removed), and can then start another under its name.
- **An answer can be lost, and then the one who waits is told so,** with a 502: when it is larger than 256 KiB, or the gateway keeps 16 MiB of what this machine said and asked.
  The program that gave it is not asked again.
- **Relay restart.** Before invoking a local program, the relay commits a claim in `/etc/undo/inbox.sqlite` on the guest disk. A completed answer can be replayed until the gateway acknowledges it. Afterward the relay retains only the message ID. A crash between the claim and the stored answer returns HTTP 502 with an unknown outcome. Reconcile before retrying. If the disk refuses the claim, the program is not called, and the caller gets the same 502. If it refuses only the answer, the answer is given all the same. This covers the same message on the same guest history. A new request has its own ID, and a rewind restores the inbox with the application. Protect guest snapshots because pending answers may contain cookies or other credentials.
- **An interrupted save** can hold a machine until the watcher retires its gate ticket. Run `undo clean` afterward. New captures carry a machine ID and ticket so cleanup can identify abandoned saves while preserving live and sealed ones. Older unlabelled captures require manual inspection.
- **It costs saves.** A guess that goes through three machines needs at least three, one after the other.
- **What an AI asks its own model has left,** as [today](18-security.md#the-hole-for-an-agents-model), false beliefs included.
- **A person writes the rule for each guess,** as today.
- **A group is as large as one ledger.** With 500 saves and 500 messages, one look for what is to be saved took 11 ms on our Mac, and it grows faster than the number of messages.

## Prior art

The contribution here is the integration of running VM checkpoints, speculative HTTP replies and human approval. The recovery techniques have a long history.

| Work | Mechanism in the paper | What this demo does differently |
|---|---|---|
| [Strom and Yemini, Optimistic Recovery in Distributed Systems (1985)](https://www.cs.cornell.edu/courses/cs717/2001fa/papers/p204-strom.pdf), §2.4.5 | Detects orphan messages after failure and recovers from checkpoints and message logs. | A bank refusal or a human veto triggers rollback even when every machine is healthy. |
| [Nightingale et al., Speculative Execution in a Distributed File System (2005)](https://web.eecs.umich.edu/~pmchen/papers/nightingale05.pdf), pp. 4–5 | Speculator buffers output in the kernel while file system operations are speculative. | The host gateway holds configured HTTP effects, and the checkpoint covers the whole VM. |
| [Tapus and Hickey, Speculations (2006)](https://www.usenix.org/legacy/events/hotdep06/tech/prelim_papers/tapus/tapus_html/), speculative message passing | A program starts speculation and dependencies propagate through messages. This is the closest precedent for deciding who rewinds. | The gateway infers dependencies from relayed requests and replies. The shop and warehouse call ordinary HTTP endpoints without speculation primitives. |
| [Li et al., libDSE (2026)](https://www.usenix.org/system/files/osdi26-li-tianyu.pdf), pp. 7–8 | Coordinates recovery across speculative services using a dependency graph and application actions. | We use a single host ledger and restore guest processes from virtax Points. This trades application integration for capture costs and a single-host boundary. |

The distinction is narrow. Programs must communicate through the gateway, predictions are configured by hand, and released actions stay released. [Issue #104](https://github.com/nikolas-sapa/virtax-hackathon/issues/104) tracks the team's review before recording.
