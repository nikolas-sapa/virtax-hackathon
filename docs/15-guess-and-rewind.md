# 15 — Guess and rewind

Planned on 22 December 2026, **built and tested on a real virtax on 23 December**. The team chose it as our entry on the same day.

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

## How it works

| Part | Where |
|---|---|
| The relay: programs talk to it inside their own machine, so their connection lives on in a copy | `guest/relay.py` |
| The guess: served only once a save holds the request, with ids that we made up in it | `src/gateway.ts` |
| Who believes what: which machine to save, which one to put back, and what may never leave | `src/ledger.ts` |
| The watcher: a service of its own that saves and puts back, and that nobody has to start or tell | `src/watcher.ts`, `infra/watcher.sh` |
| The true answer against the guess, and the true ids in place of the made-up ones | `src/sender.ts` |

A route names its guess when the server is set up: `ROUTES` in `infra/up.sh`. The machine's image needs `python3` for the relay. Without it
its programs are told "held", as before, and `undo start` says so.

## The hard parts

### A rewound program must not notice

A copy has a new address, so its connections to the gateway are dead. But a connection that stays **inside** the machine,
on an address of its own, lives on in the copy, for that address does not change.

So there is a small relay inside the machine. The program talks to the relay, and the relay talks to the gateway. After a rewind only the
relay's own connection is dead. It asks again, with a key that it keeps in its memory, and passes the true answer on. The program has
waited a little longer, and that is all. The key also stops the relay's own second
tries from being held twice. A program that gives up and asks again is still held twice, as today.

HTTPS must then end in the relay, so each machine needs a certificate's key. A program with root could read it, and could
only fool programs in its own machine: machines cannot reach each other.

The relay is on `127.0.0.2`. When virtax starts a copy, it writes the copy's name over every line of `/etc/hosts` that begins with
`127.0.0.1`, and the websites' names were gone. We found this only on a real virtax.

### Some guesses are always wrong

Nobody can guess a random payment id. If that counted as wrong, we would rewind every time and gain nothing. So a guess may hold **ids that we
made up**. When the true id is known, the gateway keeps both, and from then on puts the true one in what the machine sends, and
the made-up one in what it receives. The machine never learns the difference.

This works only while the id is passed on as it is. If a program hashes, shortens or encodes it, we cannot find it. The reviewer sees every made-up id.
Inside a file that is not text it is found too, and no other byte changes.

A true id takes the place of ours only if it is text of 8 or more letters, digits, or one of `. _ ~ -`. A short one, such as `7`, would be found by
chance in any later answer. One such as `x&euros=999` would change the request around it, which nobody reviewed. With any other id, a number
included, the guess counts as wrong: the machine goes back and is told the true answer as it is.

This changes promise 1. What is sent is what was reviewed, **except that each listed made-up id is replaced by the true one**.
Nothing else may change.

### What counts as wrong

A route says how to guess: a fixed answer, with places for made-up ids. **No AI model makes a guess.** A route without a
guess says "held", as today. The true answer is compared with the guess:

| The true answer | What happens |
|---|---|
| It went through (HTTP 200 or an explicit equivalent), and is the same in the fields that the route says matter | Go on with the next request |
| Anything else, such as "card declined" | Stop. Discard everything asked for after it. Rewind, and give the true answer |
| Nobody can tell, after a crash or a timeout | Stop, and a person decides, as today |

A real answer always has a time and a request number that no guess can match. So a route also lists the fields that do not matter, and the
reviewer sees that list. The program keeps the guess for those fields.

The gateway guesses HTTP 200. A route may declare `equivalentStatuses = [201]` if the program treats a 201 with matching fields exactly like a 200. Review shows these exceptions. The ledger records them and the ignored fields when the request arrives. A matching body alone cannot turn a 202 into a completed payment. Response headers are not compared or preserved for guessed sites. Use guesses only when status and body suffice.

The sender must stop at a wrong guess whatever its status, even a "200". And once the program has the true answer, that request must no
longer block the ones after it, also when it was refused.

### A copy believes the guess too

A machine is copied after its program was told "paid", and a person keeps the copy. So it is not enough to put back the machine that asked.
The ledger knows which machines went on from the guess, puts back the one that is alive, and lets nothing leave that any of them asked for since. A
copy made while the program still waited is different: it was told nothing yet, and gets the true answer.

### Something must save and rewind by itself

Today a person runs `undo`, and only that command holds the key to virtax. Here a service that always runs needs it. It must not be
the gateway, which the machines can reach: it is a program of its own, which asks the gateway what to do. It keeps no notes, so one that was
killed half-way is started again and finishes the work. One that was killed during a save leaves the gate of that machine closed, and nothing the machine asks for is written down. The next one opens it after
90 seconds, longer than any save is waited for ([#107](https://github.com/nikolas-sapa/virtax-hackathon/issues/107)).

### A person must approve again

What came after a wrong guess was approved on a false belief. So it is discarded, and what the machine asks for after the
rewind needs a new review.

### A person says no

An agent that never waits for approval still needs someone who can say no to one thing. `undo refuse EFFECT "the reason"` does it, while the
request is still held. It is written down as a wrong guess whose true answer is ours: a 403 with the reason. The watcher then puts the
machine back, as when a bank declines.

- **One event, so a crash cannot split it.** A gateway that dies right after the no leaves the next one knowing all of it.
- **A no or a commit, never both.** After the commit a no is refused, and the person is told so. After the no, a commit that was reviewed before it is
  refused, and so is any commit of what the agent built on that request.
- **Several no's on one history** need one rewind, to the earliest. If a person says no to an earlier request while an undo is half done, there are two.
- **It holds nothing else up.** It was never sent, so nobody waits for a receiver. A program that had given up will never hear it, and that is fine.
- **The agent can ask again.** Then it is a new request, held for a new review, and gets a guess again. The person sees that they
  said no to the same before.
- **The gateway remembers what the agent cannot.** If the machine goes back to before the no for another reason, the agent has forgotten the no too, and asks
  for the same. In four of [ten runs](16-numbers.md#a-job-with-traps) a person had to refuse one payment twice. With `undo refuse EFFECT "the reason" --always` the very same
  request, asked by this agent, its copies, or after an undo, is told that no at once: no guess, no save, no rewind. One that is held already, in a copy or a second time, is
  refused with it. `undo review` shows each time it happened, and
  `undo allow EFFECT` takes the "always" back.
- **It is the person who says "always".** Not every no lasts: "this customer was not paid" is right about an e-mail until the customer is paid. And only the very
  same request counts, letter for letter, headers aside. In other words, or with an id that we made up in it, it is a new one, held for a review.

[Kill-test 11](../killtests/11-a-person-says-no.sh) shows it on a real virtax, with Claude Code and the gateway killed in the moment of the no. In [kill-test 12](16-numbers.md#a-job-with-traps) a
person says no, the bank refuses, and the agent has more to do than one thing.

### Saves cost something

Each guess needs a save of its own, so only routes that name a guess are saved. We measured this on two GitHub servers, on 23 December, with
virtax 0.1.18, a Node program and 1 GiB of memory:

- **A machine could be saved 63 times**, up to virtax 0.1.19, and the next save never ended. 0.1.20 has no such limit: on 25 December one machine was
  saved [80 times in 15.5 s](../killtests/02-session.sh), and a machine started from the first of them and one from the last were each as they had been.
- **Each save books 192 MiB of the storage pool**, and writes far less: 13.8 GiB were booked, and the pool's file was 2.1 GiB. Removing an old
  save gives back 64 of the 192 MiB while its machine lives.
- **When the pool is full, virtax waits in silence.** It keeps [half of a small pool](https://docs.virtax.dev/setup/monitoring#the-storage-pool) in reserve, 64 GiB at most. With 20 GiB, 17 of 20 runs of kill-test 9 had writes waiting for room, and now and then a machine
  could not be stopped. All of them passed, so only a missing number gave it away. The pool is 60 GiB now, a wait for virtax ends, after
  20 seconds in an undo, and the error says how full the pool is. A save is given more, for while a [slow disk](16-numbers.md#the-disk-matters) was busy it
  needed up to 30: a person's gets 80, and the watcher's twice as long at each new try, up to the same.

## What we measured

On 23 December, on GitHub's servers (4 virtual processors, Intel and AMD, virtualization inside virtualization), virtax 0.1.18. Each test ran ten times,
each time on a server of its own, and **passed ten times out of ten**. Nobody ran a command to save or to rewind.

- [Kill-test 6](bench/06-guess-ten-times.json), the experiment of issue #35: a Python program, with no time limit and no second try, asks once and is told "paid".
  The card is declined. The same process, with its memory, gets the true answer and sees no error.
- [Kill-test 9](bench/09-declined-ten-times.json): a jammed shop in Node, 16 customers, three copies and a fix in each. We keep the right one and kill the
  gateway while its payments go out. One card is declined, and the kept copy goes back by itself. No customer is charged twice, no parcel goes out for the
  declined card, and no made-up id leaves.

| | Median | Ten runs |
|---|---|---|
| Putting the machine back, until it runs (kill-test 9) | 316 ms | 226 to 426 ms |
| From the commit to the true answer in the program (kill-test 6) | 1515 ms | 1365 to 1963 ms |
| A save for a guess (kill-test 9, the median of each run) | 188 ms | 89 to 270 ms |
| The slowest save of each run | 1825 ms | 697 to 2280 ms |

On our own server, on Google Cloud with virtax 0.1.19, both passed in the one run we measured there: 526 ms, 3062 ms, 428 ms and 2727 ms.

In 100,000 random histories with 532,904 crashes, and 127,034 no's from a person, no promise was broken
([the numbers, and how to get them again](bench/runs/2027-01-01/manifest.md)).

## The promises

6. A program gets a guess only where a route says so, and the reviewer sees each guess.
7. When a guess was wrong, nothing that was asked for after the save leaves. The machine goes back to the moment it asked, and gets the true answer.
8. A person can say no to one of them until it is committed. It never leaves, and the program hears why.

All three are checked in `test/histories.test.ts` after every step, against what each program remembers. Eight of the faults put in on purpose are about
guesses, such as a copy that keeps a wrong one, and each is noticed.

## The demo we want

`demo/rehearse.sh` is this demo, and `AGENT=yes` puts an AI agent in each copy. [Real models have run it four times](16-numbers.md#with-real-ai-models).

The jammed shop, with 16 customers. The agents repair it, each in its own copy, and we keep one that is right. The shop gets its answers at once
and works on. We commit, and **one card is really declined**. The machine goes back to that moment, and the shop sees the decline and deals
with it. We also kill our gateway half-way. The payment company's log is exact.

> **Let an AI act on the real world. Nothing happens until you say so.**

We do not say "give an AI root on production". A judge could take that apart with one question.

## What it does not do

- **Long work needs a large pool.** Each guess is a save, and our 60 GiB have room for about 150, of all machines together. Histories that are over keep
  theirs until a person runs `undo clean`. When there is room for three more, the watcher leaves those to the person and says so; without any, a save is
  refused at once, and not waited for.
- **It waits for the save.** A program gets its guess only after its machine was saved, not at once.
- **An id that a program changes is not found**, as said above. Then the made-up one would leave.
- **A guess is as good as its rule.** On a website that says no often, most of the work is thrown away.

## What we leave out

| Idea | Why |
|---|---|
| Postgres, e-mail and Git through the gateway | Each is a project of its own. A database inside the machine is rewound with it already |
| Several machines at one instant | [Multiverse](https://github.com/rhedwan/Virtax), a rival, does it already. We put the whole shop in one machine. Since 25 December we plan [another way](19-a-belief-that-spread.md): each machine is saved when it hears something new |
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
