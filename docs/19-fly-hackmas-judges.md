# 19 — Fly.io Hack-mas: the judges

Researched 24 December 2026 by six parallel research agents, from primary sources (their code, blogs,
talks, podcasts, GitHub activity). Every claim carries its source; what could not be verified is marked.

Fly has not named the Hack-mas judges yet. The panel is announced with each daily partner, starting 26
December. But Hacksgiving (23–29 November) named its judges publicly, and the pattern is one judge per
partner company plus a Fly.io judge. Box, Pinecone, and Fly.io are partners in both events, so the people
below are the likely panel. Their Hacksgiving is also the best evidence we have of what a Fly panel picks.

## Hacksgiving 2026, the previous event, and what won

- Grand prize: **Airlock** by @fgalli2001 — disposable egress-locked VMs for untrusted documents; the AI
  proposes, code decides, you approve what is risky. Security, isolation, human approval.
- Second place: **Commander Commander Commander** by @eliseworthy — agent tooling on Sprites.
- Weird Uncle Award: **ONE, 1.0 FM** by @tarikmoody — a radio station with exactly one listener, run by an
  agent on a Sprite; every hour it turns his feed into a newscast. Pure personality, rewarded.

The pattern of that panel: rule-compliant, actually-running, code-readable projects win, with a separate
prize for charm. Judging began with an automated first-pass agent (github.com/GrimTech/firstpass) that
read each entry's code without running it and scored it against the rules.

## The likely judges

### Scott Johnston — Fly.io, CEO (confirmed Hacksgiving judge)

- Appointed CEO in 2026 with the $25M Series D and the Sprites pivot ("computers for agents").
  fly.io/news/fly-io-launches-computers-for-agents/; fly.io/blog/kurt-scott-money-sprites/
- Ex-CEO of Docker (2019–2025, ARR ~$11M → ~$207M); before that Docker's first product manager, and
  Puppet, Loudcloud/Opsware, Sun, Netscape. A product operator, not a hands-on coder.
- Wrote fly.io/blog/holding-the-door-for-agents/: ≥55% of Fly.io deployments are now made by agents;
  agents should sign up, pay, and operate on their own; credentials never live on the runtime.
- Values: agents as a platform shift; security by architecture, not policy; frictionlessness; bottom-up
  developer adoption over demo theater; plain, wry, opinionated writing.
- X: @scottcjohnston. No verifiable personal code or hobby profile; rapport comes from product thinking.

What he rewards: the entry rules kept exactly (Sprite + connector, keys off the runtime); security by
design; autonomy end-to-end with no human clicking mid-flow; real utility a developer would install
tomorrow; few moving parts; a live demo on real hardware; a README written like his blog.

### Carter Rabasa — Box, Head of Developer Relations (confirmed Hacksgiving judge)

- DevRel since forever: founded Twilio's DevTools team (launched Twilio Functions), DevRel at DataStax
  and Langflow (through its acquisition), now Box. signalhire.com/profiles/carter-rabasa's-email/8050153
- His 2026 platform thesis is "Filesystems as the New Primitive for AI Agents" (AI Dev 26 talk); he wrote
  blog.box.com/box-cli-content-cli-developers-and-agents — the CLI for developers *and agents*.
- Organizes CascadiaJS and SeattleJS; advisor at Heavybit; angel investor in devtools; MBA (UT Austin).
- Values: people over projects (his JSConf EU 2014 talk), empathy as the DevRel superpower, working
  quickstarts, workshops-grade READMEs, least-privilege agents. His panel gave a Weird Uncle Award.

What he rewards: a working agent on a real filesystem with durable files across sessions; deep, genuine
platform integration; a demo with a "call the number / see the SMS" moment; quickstart polish; warmth and
a point of view; least-privilege security. X @crtr0, Mastodon @crtr0@hachyderm.io, Bluesky.

### Daniel Gafni — TypeSafe AI, Member of Technical Staff (Hacksgiving judge)

- Maintains TypeSafe's Python SDK; ex-Dagster Labs; author of dagster-ray and Metaxy; dagster-polars
  merged upstream. github.com/danielgafni; gafni.dev. MSc ML, Lomonosov Moscow State University.
- A hackathon veteran himself: wins at Zakupki.Hack, CardioSpike, RaifHack ("most loved solution").
- NixOS, Hyprland, uv, Dagger, typed Python, CI; a JOSS peer-reviewed paper; production-grade over
  demo-grade is his stated standard.

What he rewards: production conditions handled (errors, retries, cleanup); real docs; typed, tested code;
honest small scope over sprawling half-built; using the platform as intended, not fighting it; original
code that is not a template; a demo that survives a live rerun.

### Asaf Ashirov — Pinecone, Growth Marketing Lead (Hacksgiving judge)

- Growth marketing across Pulumi, HashiCorp, F5, Doppler, now Pinecone. Co-authored Pinecone Learn's
  agent guides: memory (pinecone.io/learn/ai-agent-memory/), tenant isolation, semantic code search.
- His guides quote exact numbers: 71/100 planted facts recalled at ~95 added tokens. Benchmarks, not
  adjectives. Co-author: Harshita Daddala. Merged PRs in pinecone-io/examples and agent-examples (Dec 2026).
- His thesis: agents that grow without a human gating each use — agent-led growth loops.

What he rewards: try-it-now in minutes; measured results (recall %, latency, tokens); namespaced,
per-user, tenant-isolated memory; secrets off the machine; state that survives restarts; token-cost
awareness; a sharing mechanism; a README like one of his own guides. X @asaf_ashirov.

### Michael Chiang — Ollama, co-founder (Hacksgiving judge)

- Ollama: YC company, ~10M developers, ~180k GitHub stars, ~16 people, $88M raised. Before: Kitematic
  (acquired by Docker, became Docker Desktop), AMD silicon debug, Waterloo EE. Grew up in Taipei.
- Speaks everywhere about local-first, privacy, hardware–software co-design (NVIDIA, MediaTek, TSMC
  partnerships for unified memory), lean teams, launching early. All Things Open 2024, AMD AIDevDay,
  Startup School Taipei, Microsoft Build 2026.
- Ollama was once criticized for under-crediting llama.cpp (issue #3697 forced the fix). He notices
  attribution now.
- Hobbies with evidence: FIDE chess rating 2195 (ratings.fide.com/profile/2006405); built an AI drummer
  that generates EDM drum patterns on LLaMA 3.1.

What he rewards: actually deployed, one-command run; local or hybrid open-model inference (Ollama's own
vision); data kept local where it can be; using the hardware meaningfully; a personal "I built this
because I wanted it" story; dependencies credited and licensed; small, fast, frictionless. X @mchiang0610.

### Robert-George Crupa — Apify, Applied AI Engineer (Hacksgiving judge)

- Works on apify-mcp-server at spec level (MCP Apps conformance, CSP on widget metadata, what text is
  served to agents) and on apify-evals, where he built the rubric-driven Judge Actor and multi-surface
  (MCP vs CLI vs API) comparison harnesses. github.com/RobertCrupa.
- BEng Electronic Engineering with AI (Southampton); ex-Clear-Com intercoms; tech lead and mentor;
  co-organizes Apify's agentic tools & evals nights. Personal repos: microbenchmarking, Advent of Code.

What he rewards: code that a first-pass judge agent can read and verify without running; connector
integrations that follow the spec exactly; shipped evidence of evaluation; edge cases handled; logs and
artifacts a machine could score; systems literacy (the machine matters); a specific, memorable idea.

## What the whole panel shares

1. Working and deployed beats polished and promised. Both Hacksgiving winners ran.
2. Numbers you can reproduce with one command. Three of six judges quote benchmarks in their own content.
3. Security and isolation win grand prizes at Fly events. Airlock is the template.
4. The platform's own primitives, used deeply — Sprites' persistence, connectors' key isolation.
5. Personality is a category, not a garnish — a Weird Uncle prize exists at every Fly hackathon so far.
6. Honest negatives compound credibility. Our own doc 04 already knows this; the panel confirms it.
