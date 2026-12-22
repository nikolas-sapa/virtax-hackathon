# Vision

`Undo for AI agents` exists so that people can let AI agents act boldly without fearing what they break — every action gets a save point, and one command restores everything, down to the running session in memory.
It serves developers and teams who run AI agents on real machines and currently have no real undo: existing checkpoint tools explicitly cannot undo shell commands, installed packages, or anything outside a tracked file tree.
It owns exactly one thing: whole-machine, memory-inclusive undo for agent workloads, built on virtax Points.

## Honest restore, choreographed not hidden

Restoring a running machine is fork-based; connections drop and come back.
The product shows that reconnect as proof of the memory restore, never hides it.
Every timing claim on screen is measured on our hardware, with the machine-restore time and the time-to-usable-terminal reported separately.
A claim the platform's own authors can falsify in one live question is a bug, not a feature.

## The mind lives in the machine

The agent's session state, transcript, and running processes live inside the VM, so a Point capture truly captures them.
The controller outside the VM is a dumb proxy and holds no conversation state.
If a feature requires state outside the machine to work, it does not ship as an undo feature.

## The undo path carries no intelligence

Undo is deterministic and fast: restore, revoke, reattach — no model call on the critical path.
Learned lessons are data from a fixed table, injected through the platform's own lifecycle hooks.
Model-generated lessons are a measured, gated experiment, never the demo's load-bearing moment.

## Undo the blast radius, not just the files

A restore revokes what the agent created since the checkpoint: network rules, secrets, spawned state.
A risky action runs in a fork of reality — a throwaway branch kept or discarded — never on the live machine.
Undo that leaves the agent's network access or credentials mutated is not undo.

## Proof over claims

Every number in the README has a baseline, a source artifact, and one rerun command.
The repo states what was built during the hackathon and what was not.
Negative results are published, not scrubbed; a smaller honest demo beats a larger staged one.

## Scope

This is not a sandbox platform, not a hosting product, not an agent framework, and not a multi-tenant cluster — the sponsor already sells those.
It is single-node, single-agent, single-user for the demo; multi-anything is future work, stated as such.
It runs only where virtax runs: Linux with KVM, kernel 6.17+.

A change aligns when it makes the undo loop faster, more complete, or more honestly measured, and when its demo survives a live rerun by the platform's authors.
A change should be resisted when it hides a platform behavior, puts a model call on the undo path, claims numbers measured elsewhere, or rebuilds something the sponsor's own product already ships.
