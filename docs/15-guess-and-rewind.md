# 15 — Guess and rewind

22 December 2026. **A plan. None of this is built.** It becomes the main story only if the experiment below works.

## The idea

A processor does not wait for a slow answer. It guesses, runs on, and throws the work away if the guess was wrong. We want to
do that with a whole running machine:

1. A program asks a website for something, such as a payment. The request is held, as today.
2. We save the machine at that moment, and give the program a **believable answer at once**. It goes on.
3. A person commits. Only now does the request leave, and the true answer comes back.
4. If the guess was right, nothing more happens. If it was wrong, the machine **goes back to the moment it asked**, memory included,
   and gets the true answer instead. Nothing that it wanted to send after the wrong guess has left.

**Why:** today a program is told "held". One that needs the website's answer is stuck there, which is our biggest weakness
([doc 14](14-ordinary-programs.md#what-it-does-not-do)). Undo then stops being only a button. It is how the system recovers.

## What we have, and what is missing

| Part | Now |
|---|---|
| Requests of unchanged programs are held whole | Built, tested on a real virtax |
| Machines are saved and rewound with their memory | Built, tested on a real virtax |
| Requests leave in order, and a crash loses and repeats nothing silently | Built, tested on a real virtax |
| An answer that is a guess | **Missing** |
| A save while a program waits for its answer | **Missing.** Today a checkpoint waits until no program is in the middle of a request |
| A rewound program that notices nothing | **Missing.** Today its connection breaks |
| Comparing the guess with the true answer | **Missing** |
| Keeping the true answer whole, to hand it back | **Missing.** Today only the status and the first 2,000 characters are kept |
| Something that saves and rewinds by itself | **Missing.** Today only the `undo` command does, when a person runs it. The gateway has no right to |

## The hard parts

### A rewound program must not notice

A copy has a new address, so its connections to the gateway are dead. But a connection that stays **inside** the machine,
on `127.0.0.1`, should live on in the copy, for that address does not change.

So the plan is a small relay inside the machine. The program talks to the relay, and the relay talks to the gateway. After a rewind only the
relay's own connection is dead. It asks again, with a key that it keeps in its memory, and passes the true answer on. The program has
waited a little longer, and that is all. The key also stops the relay's own second
tries from being held twice. A program that gives up and asks again is still held twice, as today.

HTTPS must then end in the relay, so each machine needs a certificate's key. A program with root could read it, and could
only fool programs in its own machine: machines cannot reach each other.

**This is reasoned, not tested. The experiment is about exactly this.**

### Some guesses are always wrong

Nobody can guess a random payment id. If that counted as wrong, we would rewind every time and gain nothing. So a guess may hold **ids that we
made up**. When the true id is known, the gateway keeps both, and from then on puts the true one in what the machine sends, and
the made-up one in what it receives. The machine never learns the difference.

This works only while the id is passed on as it is. If a program hashes, shortens or encodes it, we cannot find it. The reviewer sees every made-up id.

This changes promise 1. What is sent would be what was reviewed, **except that each listed made-up id is replaced by the true one**.
Nothing else may change.

### What counts as wrong

A route says how to guess: a fixed answer, with places for made-up ids. **No AI model makes a guess.** A route without a
guess says "held", as today. The true answer is compared with the guess:

| The true answer | What happens |
|---|---|
| The same in its status and in the fields that the route says matter | Go on with the next request |
| Anything else, such as "card declined" | Stop. Discard everything asked for after it. Rewind, and give the true answer |
| Nobody can tell, after a crash or a timeout | Stop, and a person decides, as today |

A real answer always has a time and a request number that no guess can match. So a route also lists the fields that do not matter, and the
reviewer sees that list. The program keeps the guess for those fields.

The sender must stop at a wrong guess whatever its status, even a "200". And once the program has the true answer, that request must no
longer block the ones after it. Today a refused request blocks them until a person runs `undo pass`.

### Something must save and rewind by itself

Today a person runs `undo`, and only that command holds the key to virtax. Here a service that always runs needs it. It must not be
the gateway, which the machines can reach: it is a program of its own, which the gateway asks.

### A person must approve again

What came after a wrong guess was approved on a false belief. So it is discarded, and what the machine asks for after the
rewind needs a new review.

### Saves cost something

Each guess needs a save of its own. In [kill-test 5](bench/05-normal-programs.json) a checkpoint took 149 ms at the median, on a GitHub
machine. A running machine can have 64 memory layers, and the saves fill the disk. So only routes that name a guess are saved, and
removing old checkpoints (issue #29) must come before anything larger than the experiment. We do not know yet whether that also helps
with the 64 layers (issue #7).

## The experiment, before anything else (issue #35)

One unchanged Python program charges a card and prints the answer. No key, no time limit, no second try.

1. It is saved while it waits, and gets the guess "paid".
2. We commit. The payment company says "declined".
3. The machine is rewound.

**It works if** the same process prints "declined", without an error, and the payment company was asked once. Ten times out of ten, on a
real virtax. A second program, whose guess was right, must not be rewound.

**We decide as soon as we know, and on 27 December at noon at the latest.** New features stop on the 29th. If it works, we build the rest (issues #36 to #38). If not, today's demo stays our entry. It is
finished and tested, and nothing here may break it.

## New promises, only once they are tested

6. A program gets a guess only where a route says so, and the reviewer sees each guess.
7. When a guess was wrong, nothing that was asked for after the save leaves. The machine goes back to the moment it asked, and gets the true answer.

Both belong in `test/histories.test.ts`, with a fault put in on purpose for each, as for the first five.

## The demo we want

The jammed shop, as now, with a real AI agent. It repairs the shop and 37 customers are charged. It gets its answers at once and works on. We
commit, and **one card is really declined**. The machine goes back to that moment, the agent sees the decline and deals with it. We also
kill our gateway half-way. The payment company's log is exact.

> **Let an AI act on the real world. Nothing happens until you say so.**

We do not say "give an AI root on production". A judge could take that apart with one question.

## What we leave out

| Idea | Why |
|---|---|
| Postgres, e-mail and Git through the gateway | Each is a project of its own. A database inside the machine is rewound with it already |
| Several machines at one instant | [Multiverse](https://github.com/rhedwan/Virtax), a rival, does it already. We put the whole shop in one machine |
| Rejecting a branch when what it read outside has changed | It needs reading first (issue #30). Later, if there is time |
| A hundred copies | We have run three at once. We start with 3 to 10 and claim only what we measure |

## Prior art

The parts are not new, and we never write "first".

- [Speculator](https://web.eecs.umich.edu/~pmchen/papers/nightingale05.pdf) (2005) guesses a remote file system's answer, lets the process run on, holds
  its output, and rolls it back when the guess was wrong. This is the closest: we would do it for a whole machine and for websites.
- [Rethink the Sync](https://pdos.csail.mit.edu/6.828/2009/readings/rethink-the-sync.pdf) holds output until what it depends on is safely on disk.
- [Speculative Actions](https://arxiv.org/pdf/2510.04371) lets AI agents run ahead on predicted steps.
- [Crab](https://arxiv.org/html/2604.28138) and [DeltaBox](https://arxiv.org/html/2605.22781v2) save and rewind agents' sandboxes. DeltaBox says that it does
  not rewind network traffic yet.

We know these from summaries. Someone must read them before the video.
