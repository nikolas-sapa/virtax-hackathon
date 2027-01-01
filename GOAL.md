# Goal

## Objective

Win (or place) in the virtax holiday hackathon with **Undo for AI agents** — a working, honestly-measured, fully-demonstrated product submitted complete and early.

## The deliverable (definition of done)

- [ ] A public repo with a README that a stranger can follow: what it does, how to run it, what was built during the hackathon
- [ ] A working system on virtax: agent in a VM → effects held → checkpoint → undo → fork → commit of one branch ([spec](docs/11-project-spec.md))
- [x] Guess and rewind ([doc 15](docs/15-guess-and-rewind.md)), ten times out of ten on a real virtax. The team chose it on 23 December. The three-copies demo is its first half
- [ ] **The raised target, planned:** one mistake is undone in every machine that could have heard it, and the others keep running ([doc 19](docs/19-a-belief-that-spread.md), [#94](https://github.com/nikolas-sapa/virtax-hackathon/issues/94)). If it misses a gate in [PLAN.md](PLAN.md), we submit without it
- [ ] `bench.sh`: one command regenerates every number in the README, with committed result artifacts
- [ ] A ≤3-minute video showing the real system, honest timings, working demo in the first 90 seconds
- [ ] Submitted via virtax.dev/hackathon/submit **at least 24h before** the deadline (2 Jan, 23:59 CET)

## Success criteria (ranked)

1. **Submitted, complete, early** — a missing or late submission loses regardless of quality
2. **The core demo survives a live rerun** — the judges may ask to see it run; the demo path must be the rehearsed path
3. **Every claim verifiable** — one click, one command, or one file from proof (the standard that wins this jury)
4. **The promise holds under attack** — the seven promises in the spec survive random histories and a kill at every step, on real virtax; that's the scoreable delta
5. Placing is the outcome; 1–4 are the controllable inputs

## Constraints (fixed)

| Constraint | Value |
|---|---|
| Deadline | 2 Jan 2027, 23:59 CET — submit by 1 Jan evening |
| Team | 3 people (Nikolas + 2), roles: Platform / Agent layer / Surface |
| Budget | €0 — GCP free-trial N2 instance; Macs are dev machines only |
| Dead zones | Dec 24–26, Dec 31–Jan 1 (holidays) — ~5–6 effective working days |
| Platform rule | Must run on virtax on our own server: Linux, KVM, kernel ≥ 6.17 |
| Judging | Purely engineering: what it does with virtax, how hard the problem is, how well built. Presentation scores nothing |
| Admin requirements | Every member in #virtax-hackathon on Discord; star boxd-sh/virtax |

## Hard rules (from the premortems — violating these lost us simulations)

1. No model call on the undo path
2. No hidden reconnects; the fork-based restore is shown as proof
3. No timing claim we haven't measured on our own hardware
4. A change to `src/` keeps `npm test` and kill-test 3 passing
5. Cut features before cutting the demo; the fallback ladder is pre-committed, not improvised

## Out of scope (declared, not failed)

Multi-user, several servers, machines that talk to each other by anything but HTTP, GPU, Windows, non-virtax platforms, a dashboard, lessons after an undo. Ordinary programs are in scope since 22 December: [doc 14](docs/14-ordinary-programs.md).
