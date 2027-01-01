# 13 — The idea under attack

22 December 2026. Six agents attacked "Undo for AI agents" from six sides: virtax's source, a hostile judge, prior art and
rivals, correctness and security, schedule, and usefulness. This is what broke, what we changed, and what we now claim.
The product that came out is in [11-project-spec.md](11-project-spec.md).

## The verdict

**Undo alone loses.** It is virtax's documented rollback recipe with a stopwatch, and boxd, the sponsor's own product,
sells it. Several entries already checkpoint, fork and roll back. What none of them handles is what the agent already
sent: Branchbox's README says a sent email is not undone by its rollback.

**So the outbox is the product.** Whatever the agent asks of the outside world is held outside its machine, tied to the
checkpoint it depends on. Undo rewinds the machine and discards what was held since. Only a commit lets anything out.

## What broke

| Claim or plan | What is wrong with it | What we do |
|---|---|---|
| "Undo that undoes everything" | A sent email cannot be unsent | Undo everything that has not been released, and list exactly what has |
| "Atomic restore + revoke" | Several API calls; a crash between them leaves a mix | The ledger moves first, in one durable step; every other step can be run again |
| Undo revokes egress rules and secrets the agent added | A machine cannot reach the control API, so an agent cannot add any. We would revoke our own calls | Cut |
| World-only undo, keeping the agent's mind | The mind is in the machine; a point restores both | Cut |
| virtax's rollback recipe is safe to copy | It says nothing of egress, and the default is *everything*: undo would open the firewall | Always give egress; a test checks it |
| Checkpoint in the `before-capture` hook | The machine runs on after the hook, and virtax goes on without a late answer | The gateway takes nothing from before the capture until the point is ready |
| "Reads pass" | A GET can carry data out, change things, or fetch the server's cloud credentials | Deny by default, named routes only |
| Tell machines apart by address or token | Addresses are reused, and forks share all memory, tokens included | The worker's `WhoIs`, asked for each request |
| Operator commands on another port of the gateway | Machines reach every port of a host service | A Unix socket on the server |
| Forks on one network | They reach each other whatever egress says, so a loser could send through the winner | A network for each machine |
| "Exactly once" | A crash between sending and hearing back cannot be decided without the receiver's help | Such an effect is `unknown`; tried again only if the receiver honours idempotency keys |
| Undo, then the agent pays again | It has forgotten that it paid | The gateway remembers, and refuses the same request unless the agent insists and a person commits it |
| Unlimited checkpoints | A full storage pool: the next save never ends, and virtax says nothing ([doc 15](15-guess-and-rewind.md#saves-cost-something)). Up to 0.1.19 a machine's 64th save did not end either | We look at the room before each save, refuse one that has none, and say so |
| An image that is on the server already is there for the next start | virtax asks the image's registry at every start. When Docker Hub has had enough of that (`TOOMANYREQUESTS`), virtax asks again and again, and the start waits without a word. On a GitHub server it came after 45 set-ups in a row | `infra/image.sh` copies each image to the server's own registry once, and the demo and the kill-tests start from there. Cut off from Docker Hub, 11 of them [passed](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51947400210) (one job there is red for a last check of ours, which expected another error than virtax gives). `undo start` says what it waits for, and gives up after half an hour |

### And the code, attacked in turn

A review of the first version found faults that its own tests had missed. Each now has a test that failed before the fix.

| Fault | Fix |
|---|---|
| Commit, then fork an earlier checkpoint and commit that too: two histories, one payment twice. The test left undone branches out of its count and so hid it | No branch from before a commit; the test counts everything that arrived |
| An undo killed half-way forgot, when run again, to say what had left | The answer is read from the ledger, each time |
| `JSON.parse` turned account 9007199254740993 into …992 on its way out | The text is checked and never rewritten |
| A refused retry turned "in doubt" into "rejected" | It stays `unknown` |
| Two checkpoints of one machine at once could seal a point that was too old | Each closing of the gate has a ticket |
| One agent could fill the server's disk | A limit for each agent's whole history |
| The live test did not check that its kills had killed anything | It compares process ids and exit codes |

## Prior art, honestly

The parts are not new, and the README must say so.

- **Holding output until a checkpoint commits:** [Remus](https://www.usenix.org/legacy/event/nsdi08/tech/full_papers/cully/cully_html/index.html)
  (2008) did it for whole VMs, at the packet level. Rollback-recovery research calls it the output commit problem.
- **An outbox for agents:** [Cordon](https://arxiv.org/abs/2606.17573) and [AaOS](https://arxiv.org/abs/2612.14107).
- **Releasing only the winning branch's effects:** [Atomix](https://arxiv.org/abs/2602.14849).
- **Undoing a machine with its memory:** [boxd](https://docs.boxd.sh/guides/checkpoints), [Stepback](https://github.com/KJLavender/stepback), smolvm, E2B.
- **Why restored agents pay twice:** [ACRFence](https://arxiv.org/abs/2603.20625).

We found nothing that joins all three (memory-inclusive restore, effects held by checkpoint, one branch committed) at the
VM's edge. That means not found in one evening's search. **Never write "first" or "nobody has".**

### Kill-test 3, the boxd test: passes, thinly

boxd already documents memory-and-disk undo, forks, trying several approaches at once, egress control and secrets kept
outside the machine. Three claims survive: writes held by checkpoint, a receipt of what undo could not take back, and
releasing only one branch's effects. boxd already rewrites outbound HTTPS, so it could add this. Our edge has to be the
correctness evidence, not the idea.

Corrections to [doc 10](10-head-to-head.md): Stepback and E2B can branch, and Branchbox, not only xorath, is close to us.

## The strongest rival

**[Multiverse](https://github.com/rhedwan/Virtax)** forks whole clusters with their TCP connections alive, using eBPF
inside the guests, with fault injection. We will not beat it on kernel work. It does not claim a causal cut and does not
handle external effects. We compete on a hard promise that is precisely stated and tested to destruction.

## What we still cannot promise

- A released effect stays released.
- A commit is ordered, not atomic: if the third effect fails, two have left. The rest wait.
- Recognising a repeat is by exact match. The same payment in other words is not caught.
- An agent that needs the real answer to a held request has to wait for the commit. It gets a receipt, never a fake success.
  [Doc 15](15-guess-and-rewind.md) changes this where a route names a guess: the reviewer sees it, and the machine goes back when it was wrong.
- One worker only. Nothing here protects against root on the server, or a person who commits something harmful.
- A database outside the machine is not undone. Only what goes through the gateway is held.
