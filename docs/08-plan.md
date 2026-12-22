# 08 — Proposed Plan (draft — pending team sign-off)

Status: **not yet confirmed.** The timed hour-by-hour version gets generated with the playbook's `plan.py` once the team confirms. This is the shape.

## Constraints

- **Team:** 3 people
- **Budget:** €0 — virtax runs on a GCP free-trial instance (N2, nested virt, ~$55–150 of the $300 credit)
- **Calendar:** 21 Dec → 2 Jan. Dead zones: Dec 24–26, Dec 31–Jan 1. ~5–6 effective working days.
- **Macs are dev machines only** — macOS can't host virtax (no KVM, no nested virt on Apple Silicon)

## Phase 0 — Kill-tests (48h, €0–15, before any commitment to the build)

The premortem's core instruction: prove the scariest assumptions first, cheaply.

1. **GCP smoke test (~half a day, time-boxed):** N2 instance + `--enable-nested-virtualization` → `/dev/kvm` visible inside the guest → kernel ≥ 6.17 (Ubuntu 25.10 image or mainline kernel) → virtax installs → one microVM boots → fork from a Point works.
   - **If trial accounts block nested virt** → known in 1 hour → fallback: upgrade trial to paid (still $0 until the credit runs out).
   - **If the kernel fight exceeds half a day** → red flag for the whole GCP route → escalate to the team immediately.
2. **Post the 3 riskiest questions to `#virtax-hackathon`** on day 1 (fork-of-running-process semantics, sustained streams over the private network, kernel 6.17 gotchas on cloud VMs). A 24h silence is itself a data point.
3. **Join the Discord (required) + star the repo (required).**

**Gate: if Phase 0 fails, we reconvene before spending a single build hour.**

## Phase 1 — Walking skeleton (due ~Dec 26)

One task → one VM forked from a pinned Point → credentials injected → egress enforced → task output out → VM destroyed. No features, no UI, no stunts. This is the demo's skeleton.

## Phase 2 — The core loop (Dec 27–29)

- Task spec format (goal + credential scope + allowed domains)
- Secrets injection via virtax's secrets manager
- Egress allowlist enforcement + the live kill switch
- Task executor inside the VM (browser automation or API calls — deterministic, scripted tasks for the demo)
- Teardown + audit trail
- **`bench.sh` committed by Dec 28**: one command regenerates every README number (fork time, isolation check, time-to-destroy). Pinned configs. Run on two different days.

## Phase 3 — The demo beats (Dec 30–31)

1. Machine list 1 → 2 → 1 (spawn/die visible)
2. Prompt-injection page → egress block fires live, mid-task
3. Live `bench.sh` re-run
4. **Video recorded by Dec 30.** Benchmarks frozen Dec 31. Jan 1 = buffer.

## Phase 4 — Submission (Jan 1–2)

- README: what it does / how to run / what's new (what was built during the hackathon vs reused)
- ≤3-min video, working demo front-loaded in the first 90 seconds
- Submit via virtax.dev/hackathon/submit — **target: ≥24h early**. Last hand-in counts, so a final polish pass can still land on Jan 2.

## Team split (proposal, 3 people)

| Role | Owns |
|---|---|
| **Platform** | GCP + virtax + Points/pins/egress/secrets plumbing; `bench.sh` |
| **Product** | Task spec, executor inside the VM, the demo scenario + injection demo |
| **Surface** | Dashboard/CLI, README, video, benchmark presentation, Discord liaison |

## The pre-committed fallback ladder

Decided now, not on Jan 1:
1. Full demo (all beats) →
2. Fewer concurrent tasks, honest table →
3. Single-task demo + documented negatives ("here's what egress isolation costs per task")

This jury rewards honest negatives. A smaller honest project beats a big broken one.
