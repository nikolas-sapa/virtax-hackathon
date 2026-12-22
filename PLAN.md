# Plan of Record

The single source of truth for who does what, when, and what "done" means.
Background: [GOAL.md](GOAL.md) · [docs/11-project-spec.md](docs/11-project-spec.md) · [docs/12-kill-tests.md](docs/12-kill-tests.md)
Every task below is also a GitHub issue — work happens against issues, not against this file.

## Calendar reality

```
Dec 22 ──── Dec 23 ──── Dec 24 ═══ Dec 25 ═══ Dec 26 ──── Dec 27 ──── Dec 28 ──── Dec 29 ──── Dec 30 ──── Dec 31 ═══ Jan 1 ═══ Jan 2
   └── Phase 0: kill-tests ──┘   DEAD    DEAD   └─ Phase 1: skeleton ─┤
                                                          └──── Phase 2: core build ────┘─┤
                                                                                            └─ Phase 3 ─┘  DEAD   └ buffer ┘→ SUBMIT by 23:59
```

Effective working days: ~5–6. The deadlines below are hard internal gates, not suggestions.

**Roles:** 🟦 Platform (virtax, VM image, reattach, bench) · 🟩 Agent layer (in-VM agent, checkpoints, lessons) · 🟨 Surface (CLI, dashboard, README, video, Discord)

---

## Phase 0 — Kill-tests & setup (Dec 22–24) — *gate: GO/NO-GO on the whole idea*

| # | Task | Owner | Due | Done when | Issue |
|---|---|---|---|---|---|
| 0.1 | GCP project + N2 instance (Ubuntu 25.10, nested virt, kernel ≥6.17) | 🟦 | Dec 23 | `/dev/kvm` present, `uname -r` ≥ 6.17 | #1 |
| 0.2 | virtax installed, first microVM boots and answers exec | 🟦 | Dec 23 | Kill-test 1 pass recorded | #2 |
| 0.3 | **Tmux test**: Point capture mid-session → restore → does session survive? Timings recorded | 🟦+🟩 | Dec 24 | Kill-test 2 pass/fail + numbers in `docs/bench/` | #3 |
| 0.4 | **Boxd test**: differentiation audit vs boxd's own docs | 🟨 | Dec 23 | ≥3 surviving claims written down | #4 |
| 0.5 | **Lesson probe**: 20-run behavior test on a Mac | 🟩 | Dec 24 | Decision per matrix (≥90% / 70–90% / <70%) | #5 |
| 0.6 | Admin: all 3 join #virtax-hackathon, star boxd-sh/virtax, register team | all | Dec 23 | Done + screenshot | #6 |
| 0.7 | Post the 3 riskiest questions in #virtax-hackathon (restore semantics, Point frequency, GCP nested virt) | 🟦 | Dec 22 | Asked; timer started | #7 |

**GO gate (Dec 24 evening):** kill-tests 1+2 pass (or pivots decided per docs/12 §"After the battery"). No product code before this gate.

---

## Phase 1 — Walking skeleton (Dec 26–27) — *gate: the demo's skeleton exists*

| # | Task | Owner | Due | Done when | Issue |
|---|---|---|---|---|---|
| 1.1 | In-VM agent runtime image: agent harness + tmux + sshd in a virtax Machine; controller = dumb proxy | 🟩 | Dec 26 | Agent runs in-VM; no conversation state outside | #8 |
| 1.2 | Capture/restore automation + **auto-reattach layer** (the honest reconnect, automated) | 🟦 | Dec 27 | One command: restore → session visibly back with scrollback | #9 |
| 1.3 | **Walking-skeleton demo**: agent breaks thing → restore → session returns | all | Dec 27 | Works end-to-end, on camera, unrehearsed | #10 |

---

## Phase 2 — Core build (Dec 27–30) — *gate: full product, measured*

| # | Task | Owner | Due | Done when | Issue |
|---|---|---|---|---|---|
| 2.1 | Checkpoint tagging: action, diff, timestamp per Point; timeline store | 🟩 | Dec 28 | Every checkpoint queryable | #11 |
| 2.2 | `undo` CLI — modes 1–2, with honest stopwatch output (machine-restore vs time-to-terminal, separate) | 🟨+🟦 | Dec 28 | One command; timings printed, measured | #12 |
| 2.3 | Blast-radius revoke: egress rules + secrets minted since checkpoint reverted atomically | 🟦 | Dec 29 | Demo: undo revokes the rule the agent added | #13 |
| 2.4 | Branch mode: fork risky command at ~0.09s, keep/discard the branch | 🟦 | Dec 29 | Risky command never touches live machine | #14 |
| 2.5 | Lesson table + `after-start-from-point` hook injection (**gated on 0.5**) | 🟩 | Dec 29 | Deterministic injection works; or formally descoped | #15 |
| 2.6 | `bench.sh`: regenerates every README number; committed JSON artifacts; run on 2 different days | 🟦 | Dec 29 | Two clean runs; artifacts committed | #16 |
| 2.7 | Minimal dashboard: checkpoint timeline, diff view, restore button | 🟨 | Dec 30 | The demo's visual backbone | #17 |
| 2.8 | **Scope freeze** — no new features after this point, only fixes | all | Dec 29 | Agreed in Decisions log | #18 |

---

## Phase 3 — Demo & docs (Dec 30–31) — *gate: submission-ready*

| # | Task | Owner | Due | Done when | Issue |
|---|---|---|---|---|---|
| 3.1 | Demo script written (90s core, per docs/11) + rehearsed ×10 | 🟨 | Dec 30 | 10/10 clean runs | #19 |
| 3.2 | **Record the ≤3-min video** (demo in first 90s; honest stopwatch on screen) | 🟨 | Dec 30 | Final cut done — not left to Jan | #20 |
| 3.3 | README final (Arcy anatomy: try-it ladder, numbers table w/ baselines + rerun commands, honest negatives, what-was-built-when) | 🟨+all | Dec 31 | A stranger can run it | #21 |
| 3.4 | Live-run rehearsal + fallback ladder (full-auto / keypress / pre-baked) | all | Dec 31 | Rehearsed on the real machine; ladder decided | #22 |

---

## Phase 4 — Submit (Jan 1–2) — *gate: submitted ≥24h early*

| # | Task | Owner | Due | Done when | Issue |
|---|---|---|---|---|---|
| 4.1 | Verify everything cold: fresh clone → README → run → video link | 🟦 | Jan 1 | Clean-machine pass | #23 |
| 4.2 | **Submit** via virtax.dev/hackathon/submit | Nikolas | **Jan 1 evening** | Confirmation screenshot | #24 |
| 4.3 | Optional polish pass → resubmit (last hand-in counts) | all | Jan 2 | Only if it strictly improves | #25 |

---

## The fallback ladder (decided NOW, not on Jan 1)

1. Full demo (all beats) →
2. Fewer features, honest table (drop branch mode or blast-radius) →
3. Single-flow demo: break → undo → session back + honest numbers + documented negatives

Cut features before cutting the demo. A smaller honest demo beats a bigger staged one.
