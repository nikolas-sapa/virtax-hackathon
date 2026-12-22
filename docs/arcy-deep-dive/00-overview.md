# 09 — Arcy Deep-Dive (learning-only analysis)

Four parallel analysis agents read the public Arcy repository (`github.com/trusebass/Arcy-ArcticHack26`, cloned locally for read-only study) and extracted everything we can legitimately take: ideas, architecture concepts, design principles, frontend/UX craft, tooling, and team process.

## The legal line, stated plainly

- The repo has **no license file** → all rights reserved by default → **zero code reuse, ever**.
- What we take: **concepts, patterns, principles, and lessons** — all rewritten in our own words. Ideas and approaches are not protected by copyright; code is.
- Where these docs name Arcy files, they do so only as *evidence pointers* ("they keep the registry in `arctic_runtime/`"), never as copy sources.

## Why study Arcy at all

It won (at minimum) a major track at an engineer-judged hackathon where the sponsor was — like virtax — a VM/sandbox platform. Its winning pattern (mass the platform's hardest primitive, measure everything, demo live, stay honest) maps almost 1:1 onto our virtax entry.

## The four analyses

| Doc | Focus |
|---|---|
| [01-architecture.md](01-architecture.md) | System design, data flow, the 8 design principles worth stealing, anti-patterns they avoided |
| [02-frontend-ux.md](02-frontend-ux.md) | How the demo works, the event-contract trick, UX principles, what our demo UI should copy conceptually |
| [03-tooling-workflow.md](03-tooling-workflow.md) | Their multi-agent team setup, the "sources, not summaries" discipline, testing/deployment patterns, a starter operating manual for us |
| [04-product-strategy.md](04-product-strategy.md) | How they scoped in hours, the README-as-judging-artifact anatomy, the 5 highest-leverage takeaways |

## The one-paragraph takeaway

Arcy won not because of what it built but **how verifiable it was**: every claim in their README is one click, one command, or one file away from being checked; their demo is a scripted-but-honest story with real timings; their repo's *process* (decision logs, live tracker, honest failure notes) is itself evidence the thing was really built and really works. We adopt the verification machine, the event-contract demo architecture, the sources-not-summaries discipline, and the lane-based team model — and write every line of our own code.
