# 07 — Premortem

Method: "It's January 3rd and the project lost. Why?" Seven parallel failure-mode analysts, one per failure class, each grounded in the actual plan. Full synthesis archived in the working notes; this is the decision-relevant version.

**Verdict: all 7 came back RED against the original plan. None killed an idea — all killed the same thing: the sequencing.**

## Executive summary

- **Most likely cause of death:** every load-bearing number was *assumed* (from vendor marketing or batch benchmarks) and *measured last* — in the calendar's dead zone. The plan's identity was those numbers.
- **Most overlooked risk:** "fork is fast" ≠ "fork is free." Copy-on-write only shares pages nobody has written; a working VM dirties its private memory within seconds. Second: the platform maintainers — the only lifeline on a 1-week-old product — are on holiday exactly when a first-time user hits the walls.
- **Best case where it fails anyway:** everything works, the honest numbers are modest, and the entry reads as "a wrapper" next to deeper projects.

## The risk register

### 🔴 Plan-killers (all fixed by re-sequencing)

| # | Risk | The fix |
|---|---|---|
| 1 | Load-bearing numbers measured last (streaming latency, capacity, migration pause) | **Spike-first:** prove the riskiest assumption in 48h before any feature work |
| 2 | Capacity arithmetic never done (`max = cores ÷ (threads × RTF)`) | Derive every demo claim from a measured equation; never the reverse |
| 3 | CoW memory assumptions ("fork = free memory") | Verify shared-vs-private memory empirically before designing around it |
| 4 | Demo stunts built on vendor benchmarks measuring the *wrong* thing (18ms migration = clean VMs, not hot ones) | Every stunt gated on a passing core; each has a pre-agreed fallback |
| 5 | Environment assumptions untested (kernel ≥ 6.17, nested virt on the chosen host) | Day-1 smoke test: kernel → virtax → one microVM → fork. Half a day, time-boxed |

### 🟠 Major risks

| # | Risk | The fix |
|---|---|---|
| 6 | One unreproducible number poisons the whole README | Single-command `bench.sh` committed by day 6; pinned configs; run on two different days; label measured vs extrapolated |
| 7 | Calendar collapse: ~11 days with Dec 24–26 + Dec 31–Jan 1 dead; server provisioning lag; maintainers unreachable | Server live day 1; **walking skeleton due Dec 26**; the 3 riskiest questions posted to Discord on day 1; named owner per day; video recorded by Dec 30; Jan 1 = pure buffer |

### 🟡 Recoverable

| # | Risk | The fix |
|---|---|---|
| 8 | "Just a wrapper" perception | Measured depth + one virtax-native hard element + honest negatives (this jury's house style) |

## The meta-lesson

> The premortem didn't change *what* we build. It changed *the order we build it in*: prove the scariest assumption for €0–15 in 48 hours, gate every stunt on a working core, and pre-commit to the honest fallback so the last 48 hours are a decision already made, not a scramble.
