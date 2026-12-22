# 09.4 — Arcy Product Strategy, Scoping & Judging Analysis (Learning Notes)

Concepts only; paths as evidence pointers. No code reproduced.

## 0. Context that shaped everything

Two facts frame every choice they made (preserved verbatim in their `sources/` folder):

- **The dev window was ~8.5 hours** — a one-day sprint where the prize was *advancing* to day two. Every scoping decision was made against a same-evening demo.
- **The judging rubric was published up front**: five criteria of 20 points each (technical execution, sponsor integration, business logic, creativity, demo), and the VM-sponsor track **explicitly demanded numbers with a baseline and a rerunnable script**.

Their entire README and repo organization is a deliberate answer to those two facts. **They read the rubric first and built the artifact backward from it.**

## 1. Their scoping method

1. **Idea → wedge in one morning, with an existing asset bank.** They started from a huge abstract concept and sharpened it with judge-feedback in mind *before building* — the meeting notes record the lesson that "this is for everyone" won't land. Critically, they already owned working pieces from prior projects, and their decision log records rebuilding those assets inside the hackathon repo to satisfy the "built during the event" rule — including removing an earlier prototype from the repo *and its git history*. They treated rule compliance as a build item.
2. **A single-sentence thesis that contains the moat.** The tagline names the category, states the differentiation vs the obvious competitor (browser automation), and implies the technical risk worth respect. They anchored the thesis to a public research paper and **named their closest competitor and their delta in writing, on day one**.
3. **Lanes, not features.** Four humans each owned a lane on a shared agent relay; the tracking board organized work into five vertical lanes with per-node owners — including a **"proof and demo" lane as a first-class lane from the start**, and honestly-unassigned nodes.
4. **Scope discipline visible in the layout.** ~8 small, independently demonstrable components, each with its own README and tests; several deliberately zero-dependency. They cut scope by **constraining the problem, not shrinking ambition**: one explicitly stated boundary ("parameter-free read actions only") made everything else believable. The demo surface was three mapped sites — not "the mapped internet".
5. **A documentation system designed to prevent drift and lying.** The verbatim-sources discipline (see 09.3) plus a dated decisions log plus per-site honesty cards (what was mapped, what failed, what returns HTML instead of JSON) plus written corrections that supersede earlier statements rather than silently overwriting them.
6. **What they explicitly skipped:** sign-in-gated personal endpoints on demo sites (deferred with a reason), write paths, claims from a failed benchmark, sales/traction (the rubric gave it zero points — they didn't chase it).

## 2. The README as a judging artifact — anatomy, section by section

1. **Identity block**: logo, name, one-line positioning. Job: "what is this" in three seconds in a pile of 40+ repos.
2. **Badge row + partner logos**: live-site link, try-the-app link, event badge. Job: signal *deployed and clickable* before the judge forms the question.
3. **Two screenshots with captions**: proof-of-existence for a judge who never runs anything.
4. **Contents anchors**: respects the skimming judge.
5. **One dense positioning paragraph**: four sentences carrying the entire thesis — every noun maps to a directory. A technical judge can judge the architecture's sanity from one paragraph.
6. **Architecture table where each row is a capability sentence**: folder → what it does → key files → the interesting trick. Job: credibility — proves the repo is real, decomposed, non-trivial, and tells judges exactly where to verify.
7. **"Try it" — a runnable ladder**: ~9 copy-pasteable commands escalating from *run the test suite* (deliberate trust move: "we have tests, judge us") → smallest runnable unit → one end-to-end action → the impressive benchmark → **live URL + health check** (the cheapest possible proof it's running right now).
8. **"Numbers" — the table that wins engineer judges**: five columns — Metric | Measured result | **Baseline** | **Source file** | **Rerun command**. Every number anchored to a committed JSON artifact with a human-readable twin. **Then the negative result**: a variant they tested that measured *slower*, with "we do not claim any speedup from it". This converts the table from marketing into evidence — a team that disclaims a result against its own interest is trusted on all the other numbers.
9. **"How the sponsors are used" — one bullet per sponsor**, each naming exact files and what the sponsor does in the architecture. Rubric compliance made effortless.
10. **Team, repo map, credits** — with an assets-provenance note signaling legal hygiene.

**Cross-cutting principle: every claim is either one click away (live URL), one command away (rerun ladder), one file away (committed data), or explicitly disclaimed. Nothing requires faith.**

## 3. Lessons for our README/demo at the virtax hackathon

1. **Read the rubric first; keep it verbatim in the repo** (`sources/`-style). Cite it when making scoping decisions. Also gives our AI agents a non-drifting source of truth.
2. **"Numbers" as a mandatory README section**: result, baseline, source file, rerun command, plus one honest negative-result note. A per-item breakdown table beats a single multiplier.
3. **A "Try it" ladder, not a setup guide**: tests first → smallest unit → one end-to-end action → the impressive benchmark → live URL + health check. Every step copy-pasteable.
4. **One defensible thesis + one explicit boundary**, stated without apology. Plus a dated decisions log — when judges ask "why did you cut X", the dated answer is itself impressive.
5. **Make the demo difference visceral and pre-planned**: their concept was a *race* against the conventional alternative plus a first-run-vs-cached-repeat contrast ("40s to map · 0.2s to repeat") baked into the product itself. Design our demo around two contrasting timings of the same action. And: the demo path is real — never a scripted fallback the judges could discover.
6. **Platform-integration as a named, file-anchored section**: one bullet per virtax capability — what it powers, in which files, with a rerunnable command.
7. **Keep the honesty artifacts public.** Failure notes, corrections, unassigned tracker nodes — "this team tells the truth under deadline pressure" is exactly what engineer judges reward. Don't scrub the warts; curate them.

## 4. The 5 highest-leverage takeaways

1. **Judges reward verifiability over claims.** No statement without a way to check it in under a minute.
2. **Parallelism with a real baseline is the single most demonstrable "engineer respect" move on a VM platform.** N machines at once vs one machine N times, measured, with per-item tables and committed raw data. Start collecting early.
3. **Scope to a thesis with a moat, then cut the problem, not the ambition.** Narrow the *class* of actions until it's fully achievable and fully demonstrable; state the boundary out loud; know your asset inventory before the whistle.
4. **Honesty is a scoring strategy, not just ethics.** Disarming engineer-judges' professional suspicion is worth more than one extra feature.
5. **Run the hackathon like a production org, with "proof and demo" as a lane from hour one.** Process visibility in the repo is itself evidence the thing was really built during the event and really works.
