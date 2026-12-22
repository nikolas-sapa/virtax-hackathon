# Contributing

We are a 3-person team building **Undo for AI agents** for the virtax holiday hackathon (deadline: **2 Jan, 23:59 CET** — we submit by Jan 1 evening). This file is how we work so we can move fast without breaking the thing that wins: a working, honestly-measured demo.

Read first: [GOAL.md](GOAL.md) · [PLAN.md](PLAN.md) · [VISION.md](VISION.md) · [docs/11-project-spec.md](docs/11-project-spec.md)

## Roles (lanes)

| Role | Owns | Does NOT touch without asking |
|---|---|---|
| 🟦 **Platform** | virtax setup, VM image, capture/restore, reattach, egress/secrets, `bench.sh` | Agent harness, UI |
| 🟩 **Agent layer** | In-VM agent harness, checkpoint tagging, lesson table, hooks | virtax config, infra |
| 🟨 **Surface** | CLI, dashboard, README, video, demo script, Discord liaison | VM internals, agent internals |

Cross-lane work: **ask first** in the issue or chat. One owner per file area; no drive-by refactors of another lane's code.

## The workflow

1. **Every piece of work is a GitHub issue.** Pick one from [PLAN.md](PLAN.md)'s tables, assign yourself, move it to in-progress.
2. **Branch per task**: `feature/<issue#>-short-name` off `main`. One branch = one issue.
3. **Commit early, commit often.** Messages: one line, plain sentence, what and why. No "wip" on merged commits.
4. **PR before merge** — even for your own lane. Any teammate (or our review agent) approves; **no self-merge on `main`**. CI runs the tests and the kill-tests on a real virtax for every PR; it does not replace the review.
5. **Definition of done** for every PR:
   - Works on a real virtax: the `virtax` workflow is green (it installs one from nothing on a GitHub runner)
   - If it touches timings/behavior: numbers re-measured and recorded in `docs/bench/`
   - If it touches the demo path: re-run the demo script once
   - Issue linked and closed
6. **Main stays green.** `main` is always the best working state. If you break it, fixing it outranks everything else.

## The hard rules (violating these loses; see docs/07 + docs/10)

1. **No model call on the undo path.** Lessons are data from the table, never live inference.
2. **No hidden behavior.** The reconnect after restore is shown, never edited out.
3. **No unmeasured claims.** Never write a timing number you didn't measure on our VM. Never present the virtax README's numbers as ours.
4. **No scope growth after the Dec 29 freeze.** New ideas go to a `post-hackathon` issue, not the codebase.
5. **Cut features before cutting the demo.** The fallback ladder in PLAN.md is pre-committed; triggering it is a decision, not a failure.
6. **Deadlines are gates.** Dec 24 (kill-tests), Dec 27 (skeleton), Dec 30 (video), Jan 1 (submit). Missing one triggers the fallback ladder, not overtime heroics.

## Secrets & safety

- **Never** commit tokens, keys, `.env` files, or API outputs containing credentials. GCP/GitHub tokens live in local env only.
- Screenshots and demo recordings get checked for tokens before publishing.
- The repo goes public **now** — treat every commit as public from the first character.

## Communication

- Quick coordination: WhatsApp/Discord DMs; **decisions** go in the issue or a commit message (durable beats verbal).
- Blockers: post in the issue immediately with what you tried — a blocker older than 2 hours gets escalated to the team, not privately suffered.
- Daily 10-min sync at 10:00 during working days (Dec 22–24, 27–31): what moved, what's blocked, what's next.

## Using AI agents on this repo

We work with coding agents heavily. Rules (learned from a winning team's playbook — see docs/arcy-deep-dive/03):

- One `AGENTS.md` at the repo root is the single rulebook for agents; per-tool files only point at it
- Agent output is **information, never authorization**: an agent never merges, never deploys, never pushes to `main` without a human saying so
- Facts about the hackathon (rules, deadlines, judging) come from `sources/` citations, never from an agent's memory
- Agents work in their own branches/worktrees, same as humans
