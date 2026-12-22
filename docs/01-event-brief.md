# 01 — Event Brief

Source: https://virtax.dev/hackathon (fetched 22 Dec 2026)

## The basics

| | |
|---|---|
| **Event** | virtax holiday hackathon, by boxd (Azin Tech Operating Company B.V., Netherlands) |
| **Dates** | 21 December 2026 → 2 January 2027, 23:59 CET |
| **Teams** | 1–4 people, each on one team, 18+ |
| **Prizes** | $10,000 / $3,000 / $2,000 — cash, paid within 30 days |
| **Theme** | "Build something cool on virtax" — an application, an addition, an integration |

## Judging (the single most important paragraph)

> "The virtax team judges the technology: what an entry does with virtax, how hard the problem is and how well it is built. Not the presentation or the business idea. We may ask to see an entry run. Our decision is final."

Three axes, roughly equal weight:
1. **What it does with virtax** — does it exercise the platform's actual capabilities?
2. **How hard the problem is** — difficulty matters; a CRUD wrapper scores low
3. **How well it is built** — engineering quality

Explicitly NOT judged: presentation quality, business idea, "polished pitch".

## Submission requirements (hard requirements)

- **Public repository** with a README: what it does, how to run it, what is new
- **Video ≤ 3 minutes** showing it running (screen recording is fine)
- Submitted via the form at virtax.dev/hackathon/submit **before 2 Jan 2027, 23:59 CET**
- A team can submit again until the deadline; **the last hand-in counts**
- They may ask to see the entry run live

## Rules that matter strategically

- **Pre-existing code is allowed** if the README says what was built during the hackathon
- Third-party code allowed under its own license
- You keep all rights to what you build
- Entries must run on **virtax on your own server**: Linux x86-64 or arm64, **KVM**, **kernel ≥ 6.17**
- virtax license is free for the hackathon (and afterwards for individuals, homelabs, research, non-profits, schools, government, companies <25 people / <$10M)
- **Required:** every member joins `#virtax-hackathon` on the boxd Discord; star `boxd-sh/virtax` on GitHub
- Employees/contractors of boxd can build but not win

## What the organizers suggest building (from the virtax roadmap)

1. **Apps on top** — managed databases, managed Kubernetes, or AI sandboxes installed in a cluster on the same compute
2. **Host & guest services** — a service on every host / inside every VM that the SDK can reach (metadata, metrics, log shipper)
3. **Integration points** — eBPF programs, a placement plugin, metering, a custom API endpoint
4. **More language SDKs** — e.g. a Python SDK built on the API
5. **Installers** — for GCP/AWS or unsupported host distributions
