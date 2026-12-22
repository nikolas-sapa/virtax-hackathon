# 09.1 — Arcy Architecture & Design Principles (Learning Notes)

All concepts described in our own words; file paths cited as pointers only. No code reproduced.

## 1. Architecture map in words

Arcy lets an AI agent use websites and mobile apps the *user is already logged into*, by mapping the sites' real internal HTTP APIs rather than clicking through UIs. The key inversion: **the credentials never leave the user's browser**; the server only ever learns "which URL pattern works."

### Components and their roles

| Component | Role in one sentence |
|---|---|
| `arctic_runtime/` | The **brain and state store**: SQLite-backed registry of versioned API mappings, a job queue for paired Chrome devices, single-flight discovery coordination, one HTTP/MCP server |
| `arctic_runtime/extension/` | The **hands**: a Chrome extension that long-polls for jobs, replays a mapped call inside the user's signed-in browser (Chrome's own cookies), and returns *only a projected allowlist of fields* — cookies and full response bodies never leave the browser |
| `mapper/` | The **fast path**: pure-static JS bundle scanner — fetch page + scripts (nothing executed), extract candidate endpoints, probe logged-out, score against expected response shape. Runs in seconds, costs no VM |
| `arctic_runtime/boat.py` + capture script | The **slow path**: when static analysis finds nothing, spin up a fresh disposable sandbox VM, drive a fresh browser there, record first-party request traces, return *redacted observations only* (method, path, status, field names) with an SSRF blocklist |
| External LLM | The **tie-breaker**: picks which observed trace best matches the expected response when several candidates exist; system works even if the model's pick fails |
| `apk_mapper/` | The **fast path for mobile**: zero-dependency static APK scanner — extract endpoint candidates in deterministic passes with confidence scores, grade replayability, export OpenAPI + MCP tool definitions |
| `apk_capture/` | The **slow path for mobile**: parallel fleet of sandbox VMs running KVM-accelerated headless Android emulators with traffic capture, diffing static predictions vs live traffic into an HTML report |
| `arcy_mcp/` | The **unified storefront**: one MCP server loading every mapped site as small "tool cards", with a deterministic quality filter that drops junk (telemetry, assets, feature flags) before the agent ever sees them |
| `mcp_gateway/` | The **adapter**: capability-URL proxy so hosted AI clients can reach the runtime; the secret in the URL *is* the credential, injected server-side |
| `keenable_client/` | **Task→site routing**: turns a user request into ranked candidate domains, marking which are already mapped (cheap) vs need learning (expensive) |
| `app/` | Chat UI + billing: agent tool loop over MCP, explicit confirm-gates for writes and paid jobs, per-run vs per-map pricing |
| `deploy/` | Two plain stock containers, no image build (stdlib code volume-mounted), backend on private IPs only, separate reverse proxy as the public door, health check built in |
| `coord/` | Not product code — team agent orchestration (see doc 09.3) |

### End-to-end data flow

1. **Demand signal** — user task arrives; a routing service ranks candidate domains, annotated as *already mapped* (cheap run) or *needs learning* (expensive map)
2. **Cheap check first** — consult the registry: latest mapping for (site, action) whose *contract* still matches. The contract = canonical config + expected response schema, so any config change invalidates the mapping by construction
3. **Fast path** — on a miss, static analysis runs first: seconds, no VM, scored candidates
4. **Slow path** — if static finds nothing, a disposable VM capture runs, returning redacted trace observations only; an LLM tie-breaks between candidates
5. **Trust boundary: validation before publication** — the candidate is *never* published on the mapper's word alone. It's replayed in a real signed-in browser session; only if the authenticated read succeeds AND passes schema projection does the registry atomically promote it. A wrong guess costs one failed validation — never a bad published mapping
6. **Same call fulfills the request** — discovery and serving are the same event, so self-healing has zero extra latency for the triggering user
7. **Agent consumption** — published mappings appear as tools with generated schemas and read-only annotations
8. **Ongoing execution** — registry hit → browser replay → projected fields back → result authorized by the device's credential, not the client's

### How state is handled — the versioned registry

- One SQLite table keyed by (site, action, version), deliberately boring
- Mappings are **append-only versions, never mutated in place**; a failed candidate leaves the previous version serving
- Publication is **compare-and-swap**: promote only if the expected generation is still current; concurrent identical discoveries are idempotent successes
- **Contract hashes** make config changes self-invalidating without cache-busting
- Ephemeral state (in-flight jobs) deliberately *not* durable: expires on restart, clients re-request

### Failure handling — auto-repair on drift

- A gone-response or schema mismatch is classified as a **stale mapping** — a distinct, named error code, not a generic failure
- Drift triggers **one shared discovery per mapping generation**: concurrent failures join the same in-flight future rather than each spawning their own (dogpiling prevention)
- Repaired mappings are validated in *each caller's own session* — validators don't trust each other
- Upstream etiquette: rate-limit responses put that (device, origin) pair into cooldown rather than hammering; auth failures surface as user-actionable codes
- Bounded everything: job caps, capacity semaphores, probe limits, byte limits, timeouts on every external call

## 2. Design principles worth stealing (for our virtax platform)

1. **Separate "discovering knowledge" from "executing with credentials."** The VM that learns holds no user secrets; the holder of secrets never accepts anything unvalidated. For us: sandbox VMs produce *claims*; the trusted executor validates and commits. A compromised or hallucinating sandbox costs a failed validation, never a bad state change.
2. **Static-first cascade with dynamic fallback.** Order acquisition by cost and confidence: official specs → static analysis (seconds, free) → VM capture (minutes, priced). Compose as interchangeable steps behind one interface so the runtime doesn't care which tier won. Price mirrors the tiers.
3. **Versioned, append-only capability registry with atomic publication.** Never mutate cached knowledge; append, validate out-of-band, promote atomically; keep the old version serving during validation. Contract hashes make changes self-invalidating.
4. **Single-flight repair.** N concurrent users hitting the same stale capability share ONE re-discovery, each validating in their own context. Keyed by (subject, expected-generation), with expiry and re-arm.
5. **Fail with taxonomy, not logs.** Every failure mode has a named, user-actionable code (needs-login, rate-limited, stale-mapping...). The agent can reason about codes; not about stack traces. The error vocabulary is part of the product surface.
6. **Bounded and redacted at every trust boundary.** Hard caps on everything; every output crossing a trust boundary is a schema-validated projection of an allowlisted field set. "The sandbox's output is a redacted observation" as a platform invariant.
7. **Zero-dependency as a deployment strategy.** Stdlib-only server code = runs anywhere, deploys with no image build, fewer install steps = more demo reliability. Optional native tools behind capability checks with graceful degradation.
8. **Deterministic-first, LLM-last.** The model is used only where deterministic code genuinely can't decide (one judgment), and the system works when the model fails. Everything else is rules, scores, and filters — debuggable and near-zero cost.

## 3. What they'd likely do differently

- The GET-only scope (reads only) was a huge integrity win but capped the product; they'd generalize the validated-candidate model to writes
- Three services each hand-rolled their own HTTP/routing/auth — zero-dependency but triplicated policy; they'd extract a shared minimal layer
- In-memory job state dies on restart; they'd move to queue-backed
- Discovery trust has no drift history / per-site reliability scoring
- Benchmarks are static artifacts; a continuous harness would catch regressions

## 4. Anti-patterns they avoided (our checklist)

- ❌ No centralized credential store / server-side browser farm holding user sessions
- ❌ No "trust the extractor" publication — nothing goes live without authenticated validation (kills cache-poisoning-by-hallucination)
- ❌ No unbounded scraping — caps everywhere; rate-limit responses trigger cooldown, not retry storms
- ❌ No SSRF holes — scanners resolve-and-block private ranges, re-validate every redirect, reject IP-literal hosts
- ❌ No junk flooding the agent's tool list — deterministic quality filter with a labeled fallback
- ❌ No fat tool prompts — the model gets search + dispatch, the catalog is ranked locally
- ❌ No model-confirmable side effects — writes and spend need a human confirm event the model structurally cannot forge
- ❌ No premature abstraction — web and mobile joined only at the *export format*, not a shared class hierarchy
- ❌ No undocumented claims — every number has a baseline, a source file, and a rerun command
