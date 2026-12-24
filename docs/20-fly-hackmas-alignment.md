# 20 — Fly.io Hack-mas alignment checklist

Companion to [19 — the judges](19-fly-hackmas-judges.md). Three states: `[x]` we have it, `[~]` partial,
`[ ]` missing. Audited 24 December 2026 against the repo as it stands.

One decision sits above every box: **do we enter Hack-mas at all, and with what?** Hack-mas demands a
personal agent on a Sprite using a Sprites connector, built during 26 December – 1 January. Undo for AI
agents runs on virtax on our own server, so entering means an adaptation (the gateway + a Sprite-hosted
personal agent), rebuilt inside the Hack-mas window. That collides with the virtax deadline of 2 January.
Decide by 26 December; the boxes below are written so they serve either answer.

## The hard rules (fly.io/hackmas)

- [ ] The agent runs on a Fly.io Sprite — ours runs on virtax on GCP. Nothing on Fly yet.
- [ ] It uses at least one Sprites connector, load-bearing, keys never on the machine.
- [~] Built during Hack-mas — work started 22–23 December, before the window opens. Anything entered must
      be built from 26 December.
- [ ] A Fly.io account exists for the entry.
- [ ] One entry per person; Fly.io terms of service respected.

## What the panel shares (doc 19, §What the whole panel shares)

- [x] Working and deployed beats polished and promised — the demo runs, and the three-copies run is
      reproducible from a committed GitHub Actions run.
- [~] Numbers you can reproduce with one command — `bench.sh` and `docs/16-numbers.md` exist; GOAL still
      has "one command regenerates every number in the README" unchecked.
- [x] Security and isolation as the headline — that is the project's thesis, and Airlock (the Hacksgiving
      grand prize) is the same family. This is our strongest card.
- [~] The platform's own primitives, used deeply — deep on virtax; nothing on Sprites yet.
- [ ] A personality category entry — no charm angle planned. Hacksgiving rewarded a one-listener radio
      station. Cheap to add to the demo's last minute.
- [x] Honest negatives — "we do not claim any speedup" is already our culture (doc 04).

## Per-judge boxes

### Johnston (Fly.io, CEO) — the Sprites thesis
- [ ] The agent lives on its machine: state and memory that persist across sleeps and restarts.
- [ ] Autonomy end-to-end — the agent signs up, pays or tops up, and operates with no human mid-flow
      (his auth.md / Machine Payments line of thinking).
- [ ] Security by architecture shown in the demo, not claimed in prose.
- [ ] README and demo in the plain, wry register of his blog.

### Rabasa (Box, DevRel) — the filesystems person
- [ ] Durable files the agent actually reads and writes across sessions.
- [ ] One "call the number" moment — a demo beat where the audience sees the held request and approves it.
- [ ] Workshop-grade quickstart: one command, no dead ends. `demo/rehearse.sh` is close; a stranger-path
      check (GOAL's first box) is still open.
- [~] Least-privilege, human-approves-risky-things — the core design already says this; the demo does not
      yet show a *denied* action, only held ones.

### Gafni (TypeSafe) — the production engineer
- [x] Errors, retries, cleanup, kill-tests — docs/12 and the CI work cover this; the ten-times workflow
      runs guess-and-rewind ten out of ten.
- [x] Tests in CI on every push (four workflows).
- [~] Real docs — README is strong for us; the stranger-readability box in GOAL is still unchecked.
- [ ] Typed, tested code with a boring, reproducible setup on the target platform (Sprite equivalent of
      our demo server bootstrap).

### Ashirov (Pinecone) — memory and growth
- [ ] Persistent memory the agent accumulates — a per-user store, namespaced, that survives restarts.
- [ ] Measured retrieval numbers in the README (recall %, tokens added) if memory is added.
- [ ] Token-cost awareness stated anywhere.
- [~] Tenant isolation — per-machine isolation exists by construction; written up nowhere in README terms.
- [ ] A sharing mechanism — one shareable artifact the agent produces that markets the entry.

### Chiang (Ollama) — local-first
- [~] Open-model or hybrid inference — the agent layer plans real AI models; nothing chosen yet (doc 17
      admits "how long, we do not know yet"). Deciding the model path is on the critical path.
- [ ] Data kept local where possible, stated in the README.
- [ ] Dependencies and licenses credited in the README (the llama.cpp lesson — he checks).
- [ ] One-command run from a clean machine.

### Crupa (Apify) — evals and the first-pass judge
- [x] Code readable top-to-bottom by an automated first pass — plain code, plain prose, no fake core.
- [ ] A shipped eval artifact: a transcript or evidence file a judge agent could score mechanically.
- [~] Edge cases handled — kill-tests and the settle-refusal work are exactly this; they need to be named
      in the README, not just in docs/.
- [ ] The connector usage follows the spec exactly (this box is for the Fly entry; n/a to virtax).

## Submission mechanics (both events)

- [ ] Video ≤ 3 minutes recorded per doc 17, secrets-checked by a second viewer.
- [ ] Social post tagging @flydotio (Hack-mas) and the virtax Discord + star (virtax) done.
- [ ] Hack-mas form submitted before midnight PST 1 January; virtax form before 23:59 CET 2 January —
      aim for 24 hours early on both (GOAL's first success criterion).
- [ ] The rehearsed demo path survives a live rerun the day of submission.

## The three gaps that matter most

1. **Decide the Fly entry and build it inside the window** — everything in the hard-rules section hangs on
   this, and the calendar collides with virtax submission week.
2. **The model path for the agent layer is undecided** — it blocks the demo's timing, the video, and
   Chiang's box.
3. **Persistence as a story** — checkpoint/undo *is* persistence; neither README says so in the judges'
   words. Cheapest possible win: rewrite two paragraphs, no code.
