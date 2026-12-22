# 04 — Winning Patterns & the Arcy Deep-Dive

## This event has no past winners

Verified: the virtax repo was created 2026-11-24 and the platform launched mid-December 2026. **This is the inaugural edition** — no prior editions, galleries, or winner lists exist anywhere. Every place, including 1st, is open.

So we studied the closest proxies: hackathons run by infrastructure companies, judged by engineers.

## Case study: Arcy (Arctic Express Hack, Dec 2026)

Repo: github.com/trusebass/Arcy-ArcticHack26 — repo description: "[ArcticHack26] 1st place" (at minimum a major track; grand-prize status unverified).

**Important:** "the boat" is **Boat.dev** — a sandbox-VM *sponsor platform* of that hackathon, not a boat.

**What Arcy did:** turned web/mobile endpoints into MCP servers by mapping sites' real internal APIs, executing authenticated calls inside the user's own signed-in Chrome. Its heavy lifting ran on a **16-VM parallel KVM fleet on Boat** — headless Android emulators booting from golden snapshots.

**Why it plausibly won — the pattern:**

1. **It massed the sponsor platform's hardest primitive at scale.** 16 parallel KVM VMs, measured: 449s vs 5193s sequential — **11.6× faster**, with the raw numbers committed.
2. **Measured, reproducible benchmarks.** A README table with committed JSON artifacts and one-line rerun commands. Judges could verify every claim.
3. **A live deployment** with a health endpoint, plus the required video of it running.
4. **Radical honesty.** They tested a v3 approach, it was *not* faster (470s vs 449s), and they wrote: "we do not claim any speedup from v3."
5. **A snapshot trick as a headline number:** 43s cold setup → ~4s from snapshot.

**What transfers to virtax — and what doesn't:**

| Transfers ✅ | Doesn't ❌ |
|---|---|
| Fleet-on-the-platform's-hardest-primitive pattern | The domain (API mapping → MCP servers) |
| Measured numbers + rerun commands + committed artifacts | The sponsor stack (Boat/Keenable/CREEM) |
| Live deployment + health endpoint | The web-app/billing polish |
| Honest negative results | — |
| Snapshot/restore as a headline number | — |
| Fast-path/slow-path layering | — |

**Our use of this:** we take the *concept* (agent tasks executing in sandboxed VMs on the platform's VM primitive) and the *pattern* (measure everything, demo live, stay honest). We write 100% of the code ourselves. Ideas aren't protected by copyright; code is — and none of theirs is used.

## Winning patterns from engineer-judged hackathons

Sources: Railway Hackathon 2025 winners, Fly.io Hacksgiving 2026 (grand prize: Airlock — disposable egress-locked VMs for untrusted documents), JetBrains' "notes from the judging table".

1. **Use the host platform's hardest, most distinctive primitives — at scale.** Not "I ran a container on it."
2. **A working end-to-end demo beats ambition.** Judges decide in the first ~90 seconds.
3. **Measured, reproducible numbers > adjectives.** With methodology: medians, run counts, hardware.
4. **Radical honesty compounds credibility.** "Judges can tell when you're talking around a feature that doesn't exist yet."
5. **Scope to one thing — but deep.** Virtax explicitly weights difficulty: narrow *and* hard beats broad and shallow.
6. **The control code IS the engineering.** When to snapshot, when to kill, when to migrate — the reliability story.
7. **Live deployment, no mock core.**
8. **The README is a judging artifact.** Mirror Arcy's structure: architecture → try it → numbers → how virtax is used → honest limits.
9. **Read the rules and the judges first.** Unusually easy here: the rules page states the criterion verbatim.
