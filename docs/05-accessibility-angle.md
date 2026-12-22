# 05 — The Accessibility / Social-Impact Angle

An honest assessment, requested early: *should* we build something that helps ordinary people — e.g. making AI more accessible, or helping blind/disabled users?

## The verdict

**The framing alone scores zero — but it can still be a legitimate winner, under one condition.**

The rules say judging is "not the business idea" — so a sympathy framing earns nothing by itself. But the first judging clause — *"what an entry does with virtax"* — is a real opening:

- An accessibility project whose hardest constraints **are infrastructure constraints** (latency budgets, isolation for software that sees your screen, many users on one server) scores on engineering *and* carries the impact story in one sentence.
- An accessibility project that would run identically on any VPS answers "what does it do with virtax" with "nothing" — and loses.

**Rule of thumb: lead with the milliseconds, let the human impact be one sentence. Never the reverse.**

## Where the impact and the engineering genuinely overlap

| Accessibility need | The infrastructure problem underneath |
|---|---|
| Screen-reader AI assistants (blind users) | ~1.8s response delay is the tolerance ceiling; latency engineering is the product |
| An AI that sees your screen, files, credentials | Isolation is a real threat model: per-user VMs, enforced egress, prompt-injection containment |
| Blind users are disproportionately low-income; schools can't install assistive tech on shared machines | Multi-tenancy density: N personalized sessions on one cheap server is a hard systems problem |
| Disabled users can't tolerate downtime | Reliability primitives: hibernate/wake, migration, rollback |

## Prior art — and the gap

- **Cloud-delivered assistive environments exist in academia** (GPII initiative; Mulfari et al. ran each user's assistive software in a remote VM reached from any browser, aimed at schools/libraries) — but on **slow, cold-boot VMs**. The 30–60s wait kills it at the "walk up to a shared computer" moment.
- **Local AI assistive tools exist** (MurmurAI, Kasa, BlindApp) — single-user, no isolation, no orchestration.
- **The intersection — microVM orchestration × assistive technology — is empty.** Verified by search: nothing combines them.

## How this shaped our decision

The accessibility lens produced strong candidate ideas (live captioning for deaf users; instant personal assistive desktops) and one of them scored highest in early rounds. But it also has to survive the *actual* judging criteria and our real constraints (€0 budget, modest hardware) — which is why the final recommendation is the sandboxed agent-task platform: it inherits the same "compute that's safe to give to software that shouldn't be trusted" DNA, serves the same population (assistive-AI agents acting for users who can't verify what the software does), and fits the hardware we can actually get for free.

If the team wants the impact story front-and-center, the honest framing for THIS jury is:

> "An AI agent that acts for you — books, pays, fills forms — is only trustworthy if it runs somewhere it can't leak. We built that place: a fresh virtual machine per task, gone in one command."

That's one sentence of impact, backed entirely by engineering.
