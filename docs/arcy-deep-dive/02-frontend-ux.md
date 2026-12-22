# 09.2 — Arcy Frontend, UX & Demo Craft (Learning Notes)

Concepts and principles only; file paths as evidence pointers. No code reproduced.

## 1. What a judge actually sees — the demo anatomy

Arcy's demo is a deliberate narrative, not a product tour:

1. **Landing page**: one screen that communicates the whole pitch — giant type with the one-line thesis, animated characters embedded in the headline, trust facts ("cookies never leave your browser", price per run) as ambient corner typography. Visual identity *and* onboarding simultaneously.
2. **"Chores" chapter**: expandable rows per use case, each opening a **self-playing miniature run** — the prompt types itself, agent steps tick in with per-step millisecond counts, a result card lands, the loop restarts. Real site logos as chips.
3. **Numbers band**: huge count-up figures tied to scroll (cost to learn, cost per run, "0 cookies that leave your browser"), each paired with a live micro-widget.
4. **How it works**: a looping storyboard where the correct actor lights up per beat, with one caption at a time.
5. **Versus**: a **speed race against the obvious alternative**, animated in real proportion, with honest annotations ("1 of 2 runs") and their own measured numbers.
6. **Library**: a live wall of everything mapped, fetched from the real API — proof of scale, not a mockup.
7. **CTA → chat**, where a judge clicks a pre-filled example and watches the full run, then clicks "run again" and sees the **0.2-second cached repeat** — the whole thesis in two clicks.

## 2. How the frontend is built (concepts)

**Two frontends, one event vocabulary.** A polished React workspace for the judge demo, plus a plainer chat UI — both consume the **same typed event contract**, defined once and documented as a table in a contract doc (`WIRING.md`). The contract has ~12 event types; every work event carries an **actor** (agent / search service / VM / user's browser), a **status** (running / done / bad), a stable **id** so rows update in place rather than append, an optional **duration**, and an **estimated-vs-real flag** on money events.

**Three producers of the same stream:**
- the real backend, emitting events from a real agent tool loop;
- a scripted demo route, selectable **only** via an explicit URL flag, with the README stating the real route *never* falls back to it;
- a client-side player replaying timestamped event scripts, with a **time-scaling knob** (same script plays in 40s or 0.2s for rehearsal).

Because scripted events are shaped exactly like real events, **demo and production share one renderer** — polish done once pays off in both, and there's no "demo mode drift".

**The scripted run is choreographed as a story arc:** registry check → miss (a "bad" step) → discovery → charge → VM spin-up (named VM id + region) → results appearing one at a time (each with a tiny sound) → result card with outcome, duration, cost. A second script tells the self-repair story: site changed → what broke → remap → verify → healed. Step labels are plain-language past/present tense.

**Rendering discipline (performance rules worth adopting):**
- One clock drives everything; spinners and slides are pure CSS (stays 60fps)
- Animations only run while on screen (IntersectionObserver) and pause when the tab is hidden
- Keyed DOM patching while streaming — unchanged nodes keep identity so streaming text doesn't destroy live visuals
- Overlay-not-reflow: logs slide *over* content rather than resizing it; accordions uncover rather than stretch
- `prefers-reduced-motion` everywhere: every animated block has a still-frame fallback showing the final numbers

**Sound as micro-feedback:** tiny sounds for click / send / result, gated behind first user interaction and a global mute — never autoplayed.

**Identity continuity:** the app's animated background is reused as the landing page's ground, so entering the app feels like walking into the same world. The agent has a **character with states** (idle / working / blocked) wired to the event stream — status becomes embodied.

**Licensing leverage:** flagship generic polish blocks were **imported from a licensed third-party design collection** with attribution; hand-tuning was spent only on the event-driven run UI — the part that IS the product. Buy craft where it isn't your differentiator.

**Accessibility as craft:** live-region announcements of step completion, real buttons with aria states, keyboard-navigable storyboards, everything decorative hidden from screen readers.

**Trust architecture in the UI:**
- **Confirm cards** for writes and paid actions: server emits a preview + one-time token; the model is *structurally* prevented from confirming itself
- Cost lines carry "(est.)" until real numbers arrive; failures are **red steps that name the fix** ("Add X to .env", "Connect Y")
- A pre-flight status check surfaces "Live · N tools" or "Not connected: <reason>" in milliseconds — nothing ever hangs ambiguously

## 3. UX principles that made the demo compelling

1. **One-sentence comprehension** — the hero IS the pitch; facts are ambient typography, not a features list
2. **Show the mechanism, not just the result** — the agent-to-agent call feed makes an invisible backend legible; watching results tick in one-by-one is the "wow"
3. **Time is a first-class UI element** — every step shows duration; the landing sets an expectation ("40s first, 0.2s repeat") the demo then pays off
4. **Money is visible, estimated, reversible** — cost chips, session totals, explicit est. flags, loud out-of-credits states with a remedy
5. **Honesty as a design choice** — scripted streams quarantined behind a flag and documented; imperfect benchmark results disclosed
6. **Embodied status** — the avatar works/blocks with the event stream; long runs never feel dead
7. **Proof pages, one claim each** — each auxiliary page proves one sentence (every call has a price / we know these sites / we self-heal / this is a real business)
8. **Everything loops politely** — self-playing demos pause on user input, hold finished states while hovered, run only when visible
9. **Failures are content** — the demo deliberately includes a broken step because recovery IS the product story

## 4. What OUR demo should copy (conceptually)

For our sandboxed-task platform on virtax:

- **A typed, actor-tagged event contract as the single source of truth**, written as a table before the UI exists — statuses, stable ids, durations, est-vs-real on anything costing resources
- **VM lifecycle made visceral**: named sandbox ("sandbox-eu-7f3a · ready in 0.3s"), boot steps counting up, execution attributed to the actual machine — the judge watches the sandbox spawn and die per task. This is our "endpoints tick in one by one" moment
- **A scripted demo behind an explicit flag, sharing the real renderer** — never a fallback path; rehearse with the time-scale knob
- **Trust indicators as ambient copy**: "runs in an ephemeral sandbox, deleted after" / "your keys stay in the vault" / per-task isolation badges / live egress indicators
- **Confirm cards with human-only authority** for anything destructive or outbound
- **Fast-fail pre-flight** and **red steps that name the fix**
- **A deliberate failure story in the demo script** (injection attempt blocked mid-task) — resilience is what judges remember
- **The proof-page sidebar**: one page per claim (task ledger, sandbox fleet view, isolation proof, audit trail)
- **Performance + a11y discipline from day one**: one clock, IO-gated animation, overlay-not-reflow, reduced-motion still frames, screen-reader announcements

## 5. What to avoid

- **Demo drift**: two divergent demo/production renderers — never build a "marketing mode" the real route can fall into
- **Hanging on missing infrastructure** — ambiguous spinners during a judge demo are fatal; fail fast with a named remedy
- **Hidden or fake costs** — judges poke at billing; never show silent zeros
- **Layout-shifting animations** — uncover, don't stretch
- **Animating off-screen / ignoring reduced-motion / autoplaying over user input**
- **Slow first token / tool-schema bloat** — a sluggish first step reads as a broken demo
- **Selling the mechanism instead of the outcome** — every beat phrased as a user outcome ("Task done · 14s · sandbox destroyed"), tech vocabulary as support
- **Hand-rolling generic polish** — license good design blocks; spend craft only where it's your differentiator
