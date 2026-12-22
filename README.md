# virtax Holiday Hackathon — Research & Planning Dossier

> Everything we know, scored, and stress-tested before writing a single line of code.
> Event: [virtax.dev/hackathon](https://virtax.dev/hackathon) — 21 Dec 2026 → 2 Jan 2027, $15k in prizes, teams of 1–4.

## What we're building (winner of the head-to-head, pending final sign-off)

**Undo for AI agents, on virtax.**

Every agent action gets a save point — a virtax **Point**: a snapshot of the running machine *including its memory*. Undo rolls back everything: the files, the shell side effects, the running processes, the network rules and secrets minted since — and the agent's own session state, restored mid-conversation from RAM. Three modes:

1. **Undo the world** — files, packages, processes, everything the agent touched
2. **Undo world + mind** — the agent's session state resets too
3. **Undo the world, keep the lesson** — state reverts, but one distilled line of what went wrong is injected into the restored context, so the agent retries smarter

Plus the killer variant: risky commands run in a **0.09s fork** — a throwaway branch of reality you keep or discard.

**The pitch:** *"Undo that actually undoes everything"* — Claude Code's `/rewind` and Cursor's checkpoints explicitly cannot undo shell commands or anything outside the tracked tree; no shipped product restores a live machine's RAM + agent session + network blast-radius together. We can, because virtax's signature primitive (memory-inclusive Points) is exactly this.

*(The previously considered "sandboxed agent-task platform" lost the head-to-head — see [doc 10](docs/10-head-to-head.md); its isolation ideas survive as features of this one.)*

## Status

| Phase | Status |
|---|---|
| Research (5 lanes, 4 parallel research agents) | ✅ Done — [`docs/`](docs/) |
| Ideas generated & scored | ✅ Done — 3 candidates, winner 19/20 then revised |
| Premortem (7 failure-mode agents) | ✅ Done — all RED on the original plan; plan re-sequenced |
| Final concept decision | ⏸️ Paused — pending team sign-off |
| Timed plan (`plan.py`) | ⏳ Not run — needs final go + confirmed availability |
| Spike / build | ⬜ Not started |

## The docs, in reading order

| # | Doc | What's in it |
|---|---|---|
| 1 | [Event brief](docs/01-event-brief.md) | Rules, dates, prizes, judging criteria, submission requirements |
| 2 | [The judges](docs/02-judges.md) | Who scores us: the virtax/boxd team, their backgrounds, values, what impresses them |
| 3 | [Competition landscape](docs/03-competition.md) | What virtax is, what others are already building, where the gaps are |
| 4 | [Winning patterns](docs/04-winning-patterns.md) | Past winners of comparable hackathons, the Arcy deep-dive, what actually wins |
| 5 | [Accessibility angle](docs/05-accessibility-angle.md) | Honest assessment of the social-impact angle |
| 6 | [Ideas & scoring](docs/06-ideas-and-scoring.md) | The 3 candidates, the scoring matrix, the winner |
| 7 | [Premortem](docs/07-premortem.md) | "It failed — here's why": 7 failure modes analyzed, and the plan fixes |
| 8 | [Proposed plan](docs/08-plan.md) | The spike-first schedule (draft, pending team confirmation) |
| 9 | [Arcy deep-dive](docs/arcy-deep-dive/00-overview.md) | Learning-only analysis of the Arcy winner: architecture, frontend/UX craft, team tooling, product strategy — **concepts only, zero code copied** |
| 10 | [Head-to-head](docs/10-head-to-head.md) | Premortem × 10 agents: "Undo for agents" vs "Sandbox platform" — verdict, fixes, prior-art map, kill-tests |

## TL;DR of the research

- **This is the inaugural edition** — no past winners exist. The repo is 4 weeks old. Every place is open.
- **The judges are the platform's own engineers**, led by a CTO who wrote ~99% of the codebase. They score: *what it does with virtax, how hard the problem is, how well it's built.* Presentation and business idea score zero.
- **What impresses them:** measured numbers with methodology, honest negative results, touching the platform's hard primitives (not just calling the API), a working demo on video.
- **The crowd is predictable:** on day 2, others were already building Python SDKs and fork-based apps. The under-exploited primitives are pins, hibernate/wake, live migration, and sandboxed multi-tenancy.
- **The premortem's core lesson:** the original plan died of sequencing, not technology — every load-bearing number was assumed and measured last. The fix is spike-first: prove the riskiest assumption in 48 hours before building anything.
- **The Arcy lesson:** winners are *verification machines* — every claim one click, one command, or one file away from being checked, with honest negative results volunteered. We adopt the patterns, not the code (their repo is unlicensed; we copy nothing).
