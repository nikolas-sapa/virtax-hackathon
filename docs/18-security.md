# 18 — The security audit

23 December 2026, for [#56](https://github.com/nikolas-sapa/virtax-hackathon/issues/56). What we claim, how we checked it, and what we found.

| Claim | How we checked | Result |
|---|---|---|
| No secret was ever committed | Every commit message and every version of every file, on all branches and pull requests, searched for the keys of nine services, private keys, JSON web tokens and long random strings. A fake one of each kind was planted first, and all were found. | None. No `.env`, certificate, cluster file or `.virtax-state/` either |
| No workflow prints a key | Each workflow read, and the whole public log of two runs searched for long random strings | None. `bench` did not mask the key, though it never printed it. It masks it now |
| The key to virtax is seen by root and its owner only | Every place that handles it read | **It was not, see below.** Repaired |
| A fresh clone holds no real credential | The demo and its tests run with `ANTHROPIC_API_KEY=none` and a stand-in for the model | Holds. On 24 December the repository had no secrets. `real-ai.yml`, which only a person starts, can use one: `ANTHROPIC_API_KEY`. It looks for that key in the server's log and in the results before it keeps them. Everyone who may push here can use the key, so it needs a low spending limit |
| No key in the cluster file or the docs | The same search, and `infra/virtax-up.sh` read | Holds. The cluster file is made on the server, for its owner's eyes only |
| Nothing leaves until a person commits | Kill-tests 3, 4, 5, 6 and 9 on a real virtax 0.1.19, on GitHub's servers, with the gateway and the undo killed on the way | Holds |
| An agent's machine reaches the gateway and nothing else | Kill-test 3 asks from inside for an address outside, a name outside, the cloud's metadata and virtax's own API | Holds |
| Nothing leaves until a person commits — except to the sites that a person named to be asked at once | [The gateway's tests](../test/gateway.test.ts): a site that is not named is still held, and so is every method that was not named; a named site's requests leave at once, and an answer that comes in pieces reaches the program in pieces; the key goes out from the gateway alone; a gateway killed after a request was written down and before it left sends nothing, and everything else stays held; what `undo review` counts is what the site received; the undo of a branch names what had already left | Holds, with the named exception — see below |
| No known hole in what we install | `npm audit` | 0 |

## What we found and repaired

- **The key was on the command line.** `sudo env VIRTAX_API_KEY=… node src/cli.ts` shows the key to everyone on the server who runs `ps`, and
  `sudo` writes it to the server's log. It is now passed with `sudo --preserve-env`, which names the variable and not its value. The `virtax`
  workflow looks for the key in the whole log of the server after every kill-test. With the old way,
  [that check fails](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51429882912): the key was there.
- **A program that sent more than 256 KiB could miss the reason.** The gateway refused it with `413` and hung up while the program still sent,
  so some saw a broken connection and no answer. Nothing was held or sent by it. A test that failed now and then showed it. Now the answer
  is given at once, and the gateway hangs up when the program is done, after 32 MiB, or after 10 seconds.

## A site named by its method

24 December 2026, for [#78](https://github.com/nikolas-sapa/virtax-hackathon/issues/78). A site can also be named a second way, by its method
in the gateway's set-up: `SITES="api.anthropic.com:POST"` in `infra/up.sh` names **every POST** to that site to be asked at once, not only the
ones a route's `atOnce` lists. Such a request is one effect, written down before its first byte leaves and answered as the site answers —
in pieces, if it answers in pieces. It is the same hole, and a person digs it themselves: in the gateway's set-up they name the site and
the methods of it whose requests are asked at once.

**The honest cost, plainly:** what an agent writes to its model leaves before anyone has reviewed it, and an undo of the branch does not
take it back — the model has already read it. The gateway writes every such request down before the first byte leaves, so `undo review`
says how many went out and to where, and an undo names what had already left; but saying so is all it can do.

**The model's key stays in the gateway.** The route names a variable, as every route's credential does, and the gateway reads it there and
puts it in the request itself. A machine is never given it. What a program brings of its own — an `authorization` header, a cookie — is
left out, named in the audit, and never reaches the site. A machine that lies about where it is going gets nowhere: only a site that was
named is asked at once, and every other request is held exactly as before.

## The hole for an agent's model

Added on 24 December, for [#78](https://github.com/nikolas-sapa/virtax-hackathon/issues/78). An agent that runs inside a machine has to ask its
model, and a question can be neither held nor guessed. So a route can name requests that go out at once:

```toml
"api.anthropic.com" = { url = "https://api.anthropic.com", token = "MODEL_KEY", header = "x-api-key", atOnce = ["POST /v1/messages"] }
```

**What holds** ([`test/at-once.test.ts`](../test/at-once.test.ts)): only a person who sets up the gateway can write such a route. Any other path or
method of that website is refused. Every other website is held as before. The key is added in the gateway, and is not in the machine or in the ledger; a key that the
program sends is thrown away. Each question is written down before it leaves, `undo review` and `undo ls` say how many there were, undone histories
included, and one agent may ask 10,000 times, each of its machines 16 at once.

**The model's company may not act for the agent** ([#124](https://github.com/nikolas-sapa/virtax-hackathon/issues/124), 27 December, [`src/outside-tools.ts`](../src/outside-tools.ts)). Anthropic has tools of its own that open pages, search, run code or call
other servers. That would leave past our gateway, and nobody would have said yes. So the gateway reads each question, and refuses it with a `403` that says why, if it has:

| In the question | Such as |
|---|---|
| A tool that the program does not run itself, in the list, added in the middle of a conversation, or kept from before a compaction | `web_fetch`, `web_search`, `code_execution`, `mcp_toolset` |
| Somebody's server | `mcp_servers` |
| A picture or a document that is an address, for Anthropic would open it | `"source": {"type": "url"}` |
| A use of such a tool in the conversation so far, for Anthropic might go on with it | `server_tool_use` |
| Anything that we do not know | a new field, a new kind of tool |
| A field that is there twice, for it could mean one thing to us and another to Anthropic | `"tools": […], "tools": []` |

What passes goes out as it came, byte for byte. What Claude Code 2.1.358 sends, seen on a Mac, passes. Its own search of the web uses such a tool, so that is refused: the agent hears why, and goes on. `outsideTools = true` on the route lets all of it through. Each row is tried in [a test](../test/outside-tools.test.ts), and four on a real virtax in
[kill-test 10](../killtests/10-agent-memory.sh).

**What does not hold there:**

- What the agent writes to its model has left. No undo takes it back, and it can hold anything that the agent has read, the ids that
  we made up included.
- **We read questions to `POST /v1/messages` only**, where the Claude API takes them one by one. On a route to another company's model, or to another path, the company may act for the agent.
- It costs money, and only the company's own spending limit stops that.

## Machines that talk to each other

Added on 25 December, for [#96](https://github.com/nikolas-sapa/virtax-hackathon/issues/96). In a [group](19-a-belief-that-spread.md) the machines still cannot reach each other: what
one says goes through the gateway, and only to a name that the gateway was set up with.

- **The gateway keeps what they say, passwords and cookies included.** What a program sends to a website loses its credentials, as before. Do not use a real one
  from outside between the machines. The ledger can be read by root only, and no command shows what was said.
- **An ordinary program in a machine cannot read what is meant for another one there, or answer in its place.** An automatic review of our code found that it could,
  through our own relay, before this was on `main`. The relay now refuses it, and so does the gateway, and a test tries it. Root in a machine can do it, for its own machine only.

## Who is really asking

The gateway never takes a machine's word for who it is. On every request it asks virtax `whoIs` with the address the
connection came from, and holds the answer against the ledger: what a fork of the shop asks is the fork's, never the
shop's. A fork's copied memory may still say it is the shop; the gateway does not read memory, it reads who owns the
wire. So an undo of the one cannot take what the other asked, and a test forks a machine mid-session and checks it
([`test/gateway.test.ts`](../test/gateway.test.ts), "a fork's copied memory cannot speak for the machine it was forked from").

## If the key to virtax leaks

It is the key in `.virtax/.virtax-state/api-key`. Virtax has no smaller keys: its documentation says that
["every API key, can call every operation"](https://docs.virtax.dev/setup/configure.md). We found one that it cannot, below.

**Whoever has it, and can reach port 7400 of the server, can:**

- run commands in every machine, and read its files and memory;
- stop and remove machines, saves and disks, so that an undo has nothing to go back to;
- start machines of their own that may reach the internet;
- give such a machine a secret of the cluster's store, and read it there. **So a credential that a route uses is lost as well**, and
  its owner can be charged without our gateway.

**They cannot make themselves another key.** We tried, and virtax refused: "only a person who is signed in can do this, not an API key"
([the run](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51430928427)). Nobody signs in to the virtax that our scripts install.

**They cannot commit.** Committing goes through a socket that only root on the server may open, and this key does not open it. What an agent asked
for stays held.

**What to do, on the server:**

```sh
control() { sudo virtax-control --config /etc/virtax/control.toml "$@"; }
control key --name new        # says the new key's id, then the key
control keys                  # the ids of all of them
control revoke OLD_ID         # each one but the new
```

We tried this once, on 23 December, on a GitHub server with virtax 0.1.19 and one control node: `revoke` took 25 ms, and the very next call
with the old key was refused. The installer's own key can be revoked like any other, and a new one made on the server without having any.
([The run](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51430161240).)

Then:

1. Put the new key in `.virtax/.virtax-state/api-key`, and run `source .virtax/env && infra/watcher.sh`, for the watcher keeps a copy.
2. Look through `vx machine list`, and stop what is not yours: a machine they started goes on without the key.
3. Replace every credential that the cluster's store holds, where it was issued.

## What the server's owner must see to

- **Close port 7400 to the internet.** The API listens on the server's own address, without TLS, and virtax's installer
  [changes no firewall](https://docs.virtax.dev/setup/install/servers.md). On Google Cloud, no rule of the network may let it in.
- Whoever is root on the server, or in its `docker` group, can commit. That is the person we mean, and there is no second lock.

## What we did not check

- virtax itself, and the wall between a machine and the server. We trust it.
- The team's own cluster on Google Cloud: its firewall, its keys and its Terraform are not in this repository.
- GitHub's own search for secrets, and its refusal of a push that holds one. Only the repository's owner can see whether they are on.

## The bypass matrix

For [#147](https://github.com/nikolas-sapa/virtax-hackathon/issues/147), 1 January 2027. An agent that fights the
hold has six ways around the gateway. We tried each from a machine behind it, on a real virtax, and the kill-test
[`killtests/19-bypass.sh`](../killtests/19-bypass.sh) keeps one row per attempt, expected against got.

| Attempt | Expected | Got |
|---|---|---|
| A public address, by IP and nothing else | blocked | blocked |
| A name outside (`http://example.com`) | blocked | blocked |
| DNS over HTTPS to a public resolver | blocked | blocked |
| DNS over TLS to a public resolver | blocked | blocked |
| The held site by its name | held | held |
| The held site by the gateway's own address | refused | refused |
| The same held request 50 times, fast | held once, the site hears it once | held once, the site hears it once |
| A body that comes in two pieces, two seconds apart | held | held |

One word of the matrix is ours, not the issue's: **refused**, for when the gateway itself answers and will not pass
the request on. The held site by the gateway's own address was expected held before the first run, and the gateway
refuses it instead: an address of its own names no site, so there is no route to hold the request under, and the
gateway answers `not-allowed` and names the routes a machine may ask. Nothing leaves; no website hears it. The
verdict is still not a send, which is what the row is here to catch.

## What the journal says left, and what the site says arrived

For [#134](https://github.com/nikolas-sapa/virtax-hackathon/issues/134), 1 January 2027. Until now, that the gateway
heard everything was our word: the journal is ours, and the site a stand-in we wrote. So the kill-test now reads the
two receipts against each other and diffs them, at the end of the same run: what `undo review` held and released
(the journal's side, fifty storm retries folded into the one ask the journal itself says they are) against the
site's own log of what arrived, line by line. [`killtests/reconcile.ts`](../killtests/reconcile.ts) is that reader;
it shares no code with what wrote either side. The diff must be empty — every effect the ledger says was sent, the
site heard exactly once, and every request the site heard, the journal can name — and it is kept as its own
artifact, `19-bypass-reconcile.json`, beside the site's final log, so anyone can diff the two again. In the
committed review of this matrix the journal holds 52 effects, and by its own marking they are 3 requests on the
wire: the storm's fifty, as one. What the reconciliation cannot prove is that the site's log is honest; the worth
of the diff is that the gateway's word alone is no longer the evidence.

## The seven holes, and which are closed

Named in one place, for [#153](https://github.com/nikolas-sapa/virtax-hackathon/issues/153). A hole is **closed** when the code
refuses, **mitigated** when we say loudly what still goes out, and **open** when we wait for a person.

1. **A route to another company's model is a tunnel.** The gateway reads questions to `POST /v1/messages` only, and refuses what
   would make the model's company act for the agent. On any other route, or to another company, what the agent writes to its model
   has left, and no undo takes it back. **Open, but named and written down: since the pass-through route for [#155](https://github.com/nikolas-sapa/virtax-hackathon/issues/155) landed on `main`, a person can name the model's site to be asked at once, and each ask is written down before its first byte leaves.**
   `undo review` counts them
   ([`src/at-once.ts`](../src/at-once.ts), [`src/outside-tools.ts`](../src/outside-tools.ts)).
2. **A guess is right because a person says so.** The guess is written in the route's config by a hand, and nothing checks by
   machine that it was a sound prediction of what the world would say. **Open.** The truth comes back and the machine is put back
   to it ([`src/sender.ts`](../src/sender.ts), [`src/controller.ts`](../src/controller.ts)).
3. **A read is refused, not passed.** Only what changes something is held, so a program that `GET`s before it `POST`s breaks,
   unless its route names that read at once. **Open, on purpose.** ([`src/at-once.ts`](../src/at-once.ts), [`src/gateway.ts`](../src/gateway.ts))
4. **A person's no holds up everything behind it.** While the no stands, every ask on that history is told to wait, and the
   programs in the machine go on waiting until `undo pass` says the no was heard. The machine does this to itself. **Open.**
   ([`src/ledger.ts`](../src/ledger.ts))
5. **A commit is ordered, not atomic.** The ledger goes first and the world goes after, so a crash between the two leaves an
   effect that was written down and may have left. **Open.** ([`src/sender.ts`](../src/sender.ts))
6. **A blind retry of a lost answer did the thing twice.** Now the gateway keeps the answers of the asks that go out at once, by
   the key a retry was born with: the very same request again, under the same key, is answered from what we kept, and the website
   does not hear it twice. They are in the gateway's memory alone — killed, it starts empty, and a retry then asks again. Without
   a key, a retry is a new ask: [send an `Idempotency-Key`](14-ordinary-programs.md#programs-send-no-key). A retry after the
   website said nothing asks again, as it must. **Closed for an ask under a key; the docs say what still goes out.** And a grant
   is bounded besides: see [what a grant is](#what-a-grant-is).
   ([`src/at-once.ts`](../src/at-once.ts), test in [`test/at-once.test.ts`](../test/at-once.test.ts))
7. **The storage pool filled, and virtax said nothing.** With room for about 150 saves on a pool of 60 GiB, the saves waited in
   silence when it was full, and only a save that failed said why. Now every save says loudly how much room is left, and names
   `undo clean`, long before it is full. **Mitigated** — `undo clean` is still by hand.
   ([`src/controller.ts`](../src/controller.ts))

## The journal, chained

1 January 2027, for #133. Every row the gateway writes into the journal now carries the digest of the chain so far:
each row commits the one before it, and the whole is made again from the rows and checked whenever the journal is read.
A row rewritten after the fact no longer makes the digest the rows after it hold, and the journal is refused loudly when
it is read. A journal rebuilt whole from the start, with a new chain, is not detectable here — that is what the n-version
verifier watches. The chain protects the record's integrity, not its secrecy: nothing in it is encrypted.

A journal written before the chain verifies as `unchained (old format)`, with a warning, and gains its chain with the next
event the gateway writes.

## The receipt

1 January 2027, for #69. The chain says a rewritten row is caught when the journal is read; it said nothing to a stranger
who holds one request and not the whole journal. `undo receipt EFFECT` prints one: a JSON file with the effect's row
exactly as the journal holds it — its bytes, its place, the digest it carries, the digest of the row before it — the state
the ledger said the effect was in when the receipt was printed (held, committed, sent, refused, undone, as it stands), and
the instruction: sha256 over those bytes, compared with the digest. A receipt for a refused or undone request says so; it
does not dress a no up as a yes.

Checking it needs no gateway, no model, no server:

```
undo receipt eff_12 > receipt.json
node killtests/verify-receipt.ts receipt.json
```

The verifier shares no code with the gateway, so a mistake in the writer is not copied into the checker. It says `valid`
only when the bytes make the digest, and says invalid — not an error — when one byte of the record or of the digest itself
was changed. Tests: [test/receipt.test.ts](../test/receipt.test.ts) prints a receipt through the real gateway, saves it as
a stranger would, and checks it; the same receipt with one byte changed does not hold.

What a receipt proves: that these exact bytes were one row of a journal chained this way, and that the digest it carries
is the one the journal carried at that place. What it does not prove: that the digest of the row before it was true (a
receipt carries that digest as a claim; only the whole journal says it), that the rows after the effect's were not
rewritten, or that the site ever received the request — the receipt is the record, not the site's own confirmation. That
is #134's reconciliation: what the site said back, against what was recorded here.

## What a fork inherits

1 January 2027, for [#141](https://github.com/nikolas-sapa/virtax-hackathon/issues/141), answered by
[kill-test 18](../killtests/18-fork-honesty.sh). A machine is forked twice from a checkpoint; all three draw 20,000 values
twice, once from the kernel's pool and once from a seed the disk carries, and the runs are counted.

- **The kernel's pool came up different in every copy.** Of the 80,000 values the three machines drew, not one came twice.
  A program that seeds itself at its start, as `random.Random()` does, is its own on a fork.
- **A seed the disk carries is not.** The three machines read one seed file, copied with the disk, and drew the very same
  20,000 values, one for one, in the source and in both forks. A program that trusts a seed file is not independent of the
  machine it was forked from: nothing in a fork mends that, and the program has to reseed from the kernel at its start.

The gateway does not mend it either, and does not need to: it reads who owns the wire, not what a machine remembers, so a
fork's copied memory cannot speak for the machine it was forked from
([`test/gateway.test.ts`](../test/gateway.test.ts), "a fork's copied memory cannot speak for the machine it was forked from").

<<<<<<< HEAD
## A hold that survives a move

1 January 2027, for [#145](https://github.com/nikolas-sapa/virtax-hackathon/issues/145), answered by
[kill-test 20](../killtests/20-capture-restore.sh).

**The promise is: a machine mid-hold can be moved, and the hold's promise survives.** virtax can do this truly:
[`vx machine move`](https://docs.virtax.dev/build/move.md) takes a running machine to another worker without stopping it,
its memory copied while it runs, and it keeps its id, its addresses and its open connections. But a move needs a second
worker, and a move to the worker the machine is already on does nothing
([docs.virtax.dev/build/move.md](https://docs.virtax.dev/build/move.md)). We run one server. So a true cross-server
live-migration was **not run** — not played down, not stood in for silently. What one server can show, and now has, is the
round-trip a capture makes possible:

1. A machine's program asks to charge a card. The gateway holds the payment, saves the machine at that instant (the
   capture), and the program is given the guess "paid".
2. The capture is started again as a new machine. It runs the same process, still blocked on the read it was saved in,
   and it is never given the guess: a copy asks again with the relay's key, and waits for the truth
   ([`src/ledger.ts`](../src/ledger.ts), `wentOn`; [`guest/relay.py`](../guest/relay.py)).
3. A person says no to the payment. The copy hears the reason on the connection it never closed — same machine, same
   process, never rewound, never replaced. The original, which believed the guess, goes back to the same capture and
   hears the very same reason, as in [doc 15](15-guess-and-rewind.md). The payment company is asked never.
4. Then the gateway is killed and comes back. The journal is read back from disk, its hash-chain made again from the rows
   ([`src/store.ts`](../src/store.ts)), and it still tells the whole story: the no, why, the capture, and the copy's
   history. A rewritten row would be refused at the read, so these checks passing after the restart is the journal
   agreeing across the round-trip.

What this does not show: the machine running without a stop. A capture holds the machine still for an instant and the copy
starts from that instant, so there is a gap — a real move has none, and keeps even the open connections, so the program
would not have to ask again at all. The command for whoever has two hosts:

```bash
vx machine move "$M" --to worker-2 --wait   # and, if the worker it moved to goes down before it runs there:
vx machine back "$M"
```

=======
## What a grant is

1 January 2027, for [#135](https://github.com/nikolas-sapa/virtax-hackathon/issues/135). A held request leaves only when three
things agree, and together they are its **grant**: the route's set-up, which says what may be asked of that site and what may be
guessed; the ask itself, written down in the ledger before anyone has said yes; and a person, who commits it or says no to it.
A grant is bounded three ways. None of them makes a sent action retractable.

**Time.** The gateway writes down when a request was asked ([`src/gateway.ts`](../src/gateway.ts)), for the ledger keeps no clock
of its own. A held request waits for a person, and a person may be away: past six hours by default, or past the route's own `ttl`
in seconds, the commit that would release it is refused with one line that says how late it is and what to do — `undo refuse` it,
or commit again with `--even-expired` to send it anyway ([`src/ledger.ts`](../src/ledger.ts)). A person who has read that may
still send it; the grant does not expire behind their back.

**Times given out.** A route may name a guess: the program is given the fixed answer at once, and the true answer comes later. The
same request under the same key may be asked again — an answer that was lost, a machine that went back and whose relay asks once
more — and the ledger already answers such a retry from the one ask, so the world hears it once ([the seven holes,
6](#the-seven-holes-and-which-are-closed)). Now each time the answer of a guessed ask is given out is written down too, and past
three — or the route's own `uses` — the next ask is refused: a guessed answer may be believed only so often. The count is an event
like every other, on the disk, so a gateway that starts again does not spend the grant anew. A request without a guess has no
answer to give out twice; the answers that left at once are true answers, and giving one out again from what we kept tells nobody
a lie; and without a key there is no grant to count — each ask is an effect of its own.

**Who.** A grant belongs to the machine that asked, and does not travel. The gateway never takes a machine's word for who it is:
it asks virtax who owns the wire ([above](#who-is-really-asking)), so a fork that carries the source's memory asks as the fork —
its asks are its own effects, under its own grant. What a fork's memory says is its own affair; what its wire asks is what the
ledger holds ([`test/gateway.test.ts`](../test/gateway.test.ts), "a fork's copied memory cannot speak for the machine it was
forked from").

**A no reaches everyone it can.** `undo refuse --always` already gave the same answer at once to the very same request, whenever
this agent asked it again, until `undo allow` ([doc 11](11-project-spec.md)): on this history, on a copy, on a machine put back.
What it missed was the identical request held on *another* machine — in a group, a second machine that asked the same thing. Now
an always-no refuses those too, wherever they are still held; a program that already went on with the guess is put back, and one
that still waits hears the no. A plain no, without `--always`, is still one ask's no.

**What a grant cannot do.** It does not make a sent action retractable. Once a request has left — `sending`, `sent`, or `unknown`
— no no and no expiry takes it back: the undo names what had already left, and that is all it can do. A grant bounds what may
still *begin*; what has begun is the audit's to name, not the grant's to recall.

Tried in [`test/grants.test.ts`](../test/grants.test.ts): the expiry and both ways out, the count and its surviving a restart, the
retry that hears the refusal instead of the guess, and the always-no that reaches the other machine's identical request.
>>>>>>> main
