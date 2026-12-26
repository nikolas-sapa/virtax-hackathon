# Vision

`Undo for AI agents` exists so that people can let AI agents act boldly without fearing what they break — held external actions require approval, explicitly allowed model calls leave immediately, and one command restores its machine, down to the running session in memory.
It serves developers and teams who run AI agents on real machines and currently have no real undo: existing checkpoint tools explicitly cannot undo shell commands, installed packages, or anything outside a tracked file tree.
Where a route says so, an agent need not wait for the world either: it gets a believable answer at once, and if the true one differs, its machine goes back to the moment it asked ([doc 15](docs/15-guess-and-rewind.md)). Undo is then not only a button but how the system recovers.
It owns exactly one thing: keeping the checkpoints of machines and what those machines told the world, and each other, in agreement, built on virtax Points. Group rollback is implemented for messages carried by the gateway.

## Honest restore, choreographed not hidden

Restoring a running machine is fork-based; connections drop and come back.
The product shows that reconnect as proof of the memory restore, never hides it.
Every timing claim on screen is measured on our hardware, with the machine-restore time and the time-to-usable-terminal reported separately.
A claim the platform's own authors can falsify in one live question is a bug, not a feature.

## The mind lives in the machine

The agent's session state, transcript, and running processes live inside the VM, so a Point capture truly captures them.
Nothing outside the VM holds conversation state.
One thing must live outside, because it has to survive an undo: the ledger of what the agent asked of the world.

## The undo path carries no intelligence

Undo is deterministic and fast: fence, discard, restore — no model call on the critical path.
The same holds for guesses: a guess comes from a rule that a person wrote, never from a model, and the reviewer sees it as a guess.

## Undo what was not released, and say what was

An undo discards every effect the agent asked for since the checkpoint that has not left, and names each one that has.
A risky action runs in a fork of reality — a throwaway branch kept or discarded — never on the live machine.
A restored machine is never more open than the one it replaces.
We never say that undo undoes everything.

## Proof over claims

Every number in the README has a baseline, a source artifact, and one rerun command.
The repo states what was built during the hackathon and what was not.
Negative results are published, not scrubbed; a smaller honest demo beats a larger staged one.

## Scope

This is not a sandbox platform, not a hosting product, not an agent framework, and not a multi-tenant cluster — the sponsor already sells those.
It is single-node and single-user; more than that is future work, stated as such.
It began with one agent in one machine. Agreed on 25 December: a small group of machines that talk to each other, so that one mistake is undone in all that could have heard it ([doc 19](docs/19-a-belief-that-spread.md)). It works on a real virtax since that night.
It runs only where virtax runs: Linux with KVM, kernel 6.17+.

A change aligns when it makes the undo loop faster, more complete, or more honestly measured, and when its demo survives a live rerun by the platform's authors.
A change should be resisted when it hides a platform behavior, puts a model call on the undo path, claims numbers measured elsewhere, or rebuilds something the sponsor's own product already ships.
