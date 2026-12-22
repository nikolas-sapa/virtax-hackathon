# 11 — Project Spec: Undo for AI Agents (working name)

Status: **selected** (head-to-head winner, doc 10) — build starts after the kill-tests pass.

## One-liner

> Undo that actually undoes everything: every AI-agent action gets a save point (a virtax Point — memory included); undo rolls back the files, the shell side effects, the running processes, the network rules and secrets — and the agent's own session, restored mid-conversation from RAM.

## The product

A small control layer (+ CLI + minimal web dashboard) over a virtax cluster where AI agents run inside microVMs:

1. **Checkpoint** — before/after each agent action, capture a Point of the running VM (memory + disks). Tagged with: what the agent was about to do, the diff it produced, a timestamp.
2. **Undo** — pick any checkpoint → virtax restore (fork-based: new machine from point → traffic moved → old removed) → the agent's session state resurrects from RAM (tmux/scrollback/agent process state live in guest memory) → reattach is automatic and *shown*, not hidden.
3. **Blast-radius undo** (the composite nobody has) — restoring also revokes what was created since the checkpoint: egress rules added, secrets minted, network state. Restore + revoke, atomically, one command.
4. **Branch instead of break** — for a risky command, fork the VM at 0.09s and run it in the throwaway branch; keep or discard the branch. "Try it in a parallel timeline."
5. **Keep the lesson** (mode 3, gated — see below) — on undo, one deterministic line ("this command destroys the build") is injected into the restored context via the `after-start-from-point` guest hook. Deterministic table (failure signature → canned lesson), **no LLM on the undo path**.

## What the demo shows (≤3 min, all reproducible)

1. Agent works inside a VM (terminal + live session on screen)
2. Agent runs a destructive command → visible damage (service 500s, files gone, broken state)
3. One keypress → session visibly dies and comes back → scrollback, files, processes restored from the memory snapshot; stopwatch shows the honest numbers (sub-second machine restore; ~seconds to usable terminal — measured, labeled separately)
4. Undo also revokes the network rule the agent added mid-session (blast-radius)
5. Risky command → runs in a fork → discarded; live machine never touched
6. `bench.sh` re-runs every README number live

## The honest-claims contract (from the premortem — non-negotiable)

- The agent's mind (session/transcript/process state) lives **inside the VM**; the outside controller is a dumb proxy. Otherwise "undo the mind" is a DB delete and virtax is decoration.
- Restore is **fork-based** (virtax has no in-place swap). The demo *shows* the reconnect as proof, never hides it.
- Stopwatch claims: "sub-second machine-state restore, Ns to usable terminal" — measured on OUR hardware, never the README's bare-metal numbers presented as ours.
- Lessons are data, not inference, on the undo path. LLM-generated lessons only behind a measured ≥90% retry-success gate (kill-test 4) and a Dec 29 freeze.
- Every README number: measured result, baseline, source file, rerun command — plus one honest negative result.

## Architecture (three pieces, one owner each)

| Piece | Contents | Owner |
|---|---|---|
| **Platform** | GCP N2 (Ubuntu 25.10, kernel 6.17, nested virt) → virtax → VM image with agent runtime + tmux; Point capture/restore automation; reattach layer; `bench.sh` | Agent A |
| **Agent layer** | The in-VM agent harness (deterministic-scripted for the demo; LLM loop behind a flag); checkpoint tagging; lesson table + hook injection | Agent B |
| **Surface** | CLI (`undo`, `branch`, `ls`), minimal dashboard (checkpoint timeline, diff view, restore button), README, video, Discord liaison | Agent C |

## Scope boundaries (stated up front, per the Arcy playbook)

- One agent, one VM, one user for the demo — multi-agent/multi-user is future work, stated as such
- Mode 3 ships only if kill-test 4 passes ≥90%; otherwise it's a README "future work" paragraph
- No cluster features (single-node honest); no GPU; no Windows
- The LLM agent loop is behind a Dec 29 freeze; the demo's destructive actions are harness-invoked, never model-improvised
