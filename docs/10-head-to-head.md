# 10 — Head-to-Head: "Undo for Agents" vs "Sandboxed Agent-Task Platform"

Method: 10 parallel agents — 5 failure-mode analysts per idea (each doing its own web research: virtax docs, prior art, competitor products) + 1 head-to-head judge. Full premortem method, same as doc 07.

## The verdict

| Criterion (weight) | **A: Undo for agents** | B: Sandbox platform |
|---|---|---|
| Depth on virtax's *signature* primitives — Points with RAM, CoW rollback (40%) | **9/10** — the product *is* memory-inclusive Point-restore | 6/10 — uses more surface (fork+secrets+egress) but each is a docs quickstart |
| Prior-art / crowding, incl. the sponsor's own product (25%) | **8/10** — the gap is documented by Claude Code itself; only one adjacent in-competition entry | 3/10 — E2B/Daytona/Modal **plus boxd itself** plus ~3 hackathon entries |
| Demo quality & determinism (25%) | 7/10 — killer visual, but must be scripted to be deterministic | 9/10 — deterministic beats, but they showcase *virtax*, not the entry |
| Feasibility: 3 people, ~5–6 effective days, free-tier VM (10%) | **7.5/10** | 6/10 — browser-in-microVM under nested virt is the crunch risk |
| **Total** | **~7.9/10** ✅ | **~5.7/10** |

**Winner: Idea A — and it absorbs Idea B** (egress + secrets become features of it). B cannot absorb A without becoming A.

## Why B dies (the brutal findings)

1. **The sponsor's own shipping product implements every B differentiator, by name, in public docs**: per-task VMs, egress allowlists with changes live "within a second on running machines", host-bound secrets (architecturally *stronger* than our design — the secret never exists inside the machine), sub-200ms forks, self-hosting. An entry that rebuilds the sponsor's product, judged by the sponsor's engineers, on "how hard the problem is" — reads as redundant with ~85–90% probability.
2. **The demo beats showcase virtax, not the entry.** Every beat maps 1:1 to an API call the CTO wrote. To him, the video is his own platform's demo script — "zero engineering" by his lens. The one hard part of B (domain-correct egress: virtax filters CIDR/protocol/port, not domains — DNS rebinding, redirects, CDNs) is exactly the part the schedule forces the team to fake.
3. **Execution math doesn't close**: browser-automation-in-VM + agent runtime + redaction layer ≈ 8–12 realistic engineer-days in a ~5–6-day window with zero virtax experience. And the "no secrets in logs/screenshots" claim is an open research problem, not a config flag — one leaked token on camera kills the thesis in its own demo.

## Why A wins — and what the premortem forced it to become

All five of A's analysts came back RED **against the idea as originally pitched** — but every one of them also documented the rescue path, and the rescues converge on one coherent product:

### The five fixes (all adopted)

1. **The mind must live inside the VM.** If the conversation history lives in an outside controller (how every off-the-shelf agent stack works), a Point restore restores the *body* only and "undo the agent's memory" becomes a DB delete — no virtax needed. Fix: the agent (CLI + transcript + session state) runs entirely inside the VM; the outside controller is a dumb proxy. Then "the Point captures the mind" is literally true.
2. **Restore is fork-based — the demo must be honest about it.** virtax's documented rollback = start-new-machine-from-point → move traffic → remove old. TCP connections die; there is no in-place restore. Fix: **choreograph the reattach as the proof, not hide it** — "watch the session die and the memory bring it back": the tmux server and scrollback genuinely resurrect from the memory snapshot (the thing Claude Code's `/rewind` cannot do), after an honest ~1s reconnect.
3. **The honest stopwatch.** Claim "sub-second restore of machine state, ~3s to a usable terminal" — never "0.1s undo". The 0.09s is the clone cost, not the keypress-to-recovery path. A false claim here is falsifiable in one live question by the person who wrote the timer.
4. **No LLM on the undo path.** The "keep the lesson" mode uses a pre-built deterministic table (failure signature → canned one-line lesson) injected via the documented `after-start-from-point` guest hook — zero latency added, fully reproducible. The LLM-generated-lesson variant is a stretch goal behind a Dec 29 freeze, only if a 20-run behavior probe shows ≥90% correct-retry rate.
5. **Undo the blast radius, not just the files — the composite no prior art has.** Restore the Point **and** revoke every egress rule and secret minted since it (virtax's eBPF kill switch + write-only secrets — atomically with the machine). Plus agent-agnostic undo at the VM boundary (works for any agent, no per-tool hooks). Plus **branching**: clone-from-point at 0.09s means a risky command can run in a fork, not on the live machine — "try it in a parallel timeline".

### The prior-art map (verified)

| Prior art | What it does | What it can't do |
|---|---|---|
| Claude Code `/rewind`, Cursor checkpoints | Files + conversation | Shell commands, out-of-tree changes, running processes — **documented by their own docs** |
| Stepback | Per-step VM undo, ~140ms | No lesson retention, no blast-radius (network/secrets) undo, no branching |
| smolvm | Checkpoint lineage + CoW branching | No agent-context story, no egress/secrets undo |
| E2B pause/resume | Memory + process snapshots | No user-facing undo product, no branching-from-mid-flight |
| Reflexion (research) | Verbal lessons across retries | No real machine state — purely prompt-level |

**The defensible composite — RAM-inclusive restore + lesson retention + blast-radius undo + agent-agnostic + branching — exists nowhere as a product.** In-competition, only "xorath" is adjacent, and it does autonomous repair, not user-facing undo.

## The resulting product (one paragraph)

> **Undo for AI agents, on virtax.** Every agent action gets a save point (a virtax Point — memory included). Undo rolls back everything: the files, the shell side effects, the running processes, the network rules and secrets minted since — and the agent's own session state, restored mid-conversation from RAM. Three modes: undo the world, undo world + mind, and undo the world but keep one line of learned lessons. Risky commands can instead run in a 0.09s fork — a throwaway branch of reality. "Undo that actually undoes everything."

## The 48-hour kill-test battery (before any commitment)

| # | Test | Cost | Decides |
|---|---|---|---|
| 1 | GCP N2 (Ubuntu 25.10 image = kernel 6.17) → nested virt → virtax → one machine boots | ~half day, $0 | Platform viability |
| 2 | **The tmux test**: SSH in, tmux with distinctive pane, capture Point, make changes, restore → does the session/scrollback survive? How long is the dead screen? | ~3–4h, $0 | The core premise (mind-in-VM) |
| 3 | The "boxd test": strike every claim boxd's docs already make from our pitch — ≥3 must survive | 1h, $0 | Differentiation |
| 4 | LLM behavior probe: canned-lesson injection → 20 retries at temp 0 → % correct recovery | ~$1–5, no virtax | Whether mode 3 ships or is a stretch goal |

**Pass all four → build. Fail #2 → the pitch becomes honest world-only undo (still beats Claude Code's documented gap) or re-aim. Every failure is known by Dec 24, not Jan 2.**
