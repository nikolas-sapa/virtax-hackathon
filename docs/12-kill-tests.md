# 12 — The 48-Hour Kill-Test Battery

> **Status, 22 December 2026.** Tests 1 and 2 pass, on a GitHub runner rather than GCP: [results](bench/). Test 3 passes, thinly:
> [doc 13](13-attack.md). Test 4 is dropped with the lesson feature. A new test, `killtests/03-outbox.sh`, checks
> the product's promise on a real virtax, and passes. Still open: test 1 on a server of our own.

Run all four **before writing any product code**. Total cost: ≈$0–5 of GCP free-trial credit. Deadline: **end of Dec 24**. Every failure discovered here is cheap; the same failure on Jan 2 is fatal.

---

## Test 1 — Platform viability (≈half day, time-boxed)

**Question:** does virtax even run on our free infrastructure?

```bash
# 1. GCP: create n2-standard-4 (Intel N2 is required for nested virt; E2/N2D will NOT work)
#    Boot image: Ubuntu 25.10 (ships kernel 6.17 — verified available as linux-image-6.17.0-101x-gcp)
#    Enable nested virtualization on the instance (custom image + --enable-nested-virtualization, per GCP docs)

# 2. On the VM:
uname -r                      # must be >= 6.17
ls /dev/kvm                   # must exist (nested virt working)
# 3. Install virtax per github.com/boxd-sh/virtax (README quickstart)
# 4. Boot one microVM from an OCI image, exec a command in it
```

**Pass:** a microVM boots and answers `exec` on the GCP VM.
**Fail/over-time:** if this alone burns >1 day, the GCP route is in danger → escalate immediately (fallback: reconsider €45 Hetzner, ~€1.50/day, cancel after).

**Also verify:** free-trial accounts allow nested virt at all. If blocked → known in 1 hour → decide: upgrade trial (still $0 until credit runs out) or different host.

---

## Test 2 — The tmux test (≈3–4h) — THE core premise

**Question:** does a Point of a running machine actually preserve a live session — and what does restore honestly look like?

```bash
# 1. Boot a machine with sshd + tmux
# 2. From the Mac: ssh in, start tmux with a distinctive pane (marker file, unique scrollback)
# 3. Capture a Point of the running machine
# 4. Make changes: delete the marker file, install a package, add an egress rule, open a background process
# 5. Restore: create new machine from the Point (the documented rollback recipe), reattach
```

**Measure and record:**
- (a) Does the live SSH session survive, or drop? (expected: drops — fork-based restore)
- (b) After reconnect: is the tmux session, scrollback, and marker file state restored from the snapshot? **This is the whole thesis.**
- (c) Stopwatch: keypress → usable terminal again (expect ~2–4s; record the real number)
- (d) Time to usable prompt split into: machine create / reattach / agent-process restart

**Pass:** (b) yes, session state genuinely resurrects from RAM; total wall time acceptable and honestly measurable.
**Fail:** session state does NOT survive → the "mind in the VM" premise is dead → pivot to honest world-only undo ("checkpoints that survive `rm -rf`") or re-aim — decided Dec 24, not Jan 2.

---

## Test 3 — The boxd test (≈1h, $0, no compute)

**Question:** does our pitch survive contact with the sponsor's own product?

1. Open boxd.sh + docs.boxd.sh (agent sandboxes, egress guide) side by side with our one-paragraph pitch
2. Strike every claim boxd already makes (isolated, fork, snapshot, hibernate, agent sandbox, secrets, milliseconds, self-host)
3. Count what survives

**Pass:** ≥3 defensible claims survive that boxd cannot do for an architectural reason (expected survivors: RAM-inclusive mid-session restore + lesson retention + blast-radius undo + branching).
**Fail:** <3 survive → the idea is the sponsor's product → back to the drawing board **on Dec 24**, with 8 days left.

---

## Test 4 — The lesson probe (≈2–4h, ~$1–5 API credits, runs on a Mac, no virtax)

**Question:** does injecting a one-line lesson into a restored context actually change agent behavior, reliably?

```
Minimal loop, outside virtax entirely:
1. Scripted agent harness + one destructive-command failure scenario
2. Snapshot the context string; restore it; inject the canned lesson at the chosen position
3. Run the retry; record: did the agent avoid repeating the destructive command and recover correctly?
4. Repeat 20x at temperature 0
```

**Decision rule:**
- ≥90% correct-retry → mode 3 ships (with the deterministic mechanism)
- 70–90% → mode 3 becomes a stretch goal; demo mode 2
- <70% → cut mode 3 entirely; the rollback speed + honest reattach carries the demo

---

## After the battery

| Result | Action |
|---|---|
| All pass | Build starts (spec: doc 11). Timed plan: recon/ideate gates already passed; spike block = these tests |
| Test 1 fails | Escalate: hosting decision re-opened (Hetzner €45 = 1h fix, needs user sign-off) |
| Test 2 fails | Pivot to world-only undo pitch (still beats Claude Code's documented gap) — re-pin the demo |
| Test 3 fails | Emergency ideation session with 8 days left |
| Test 4 fails | Mode 3 cut; scope freeze per doc 11 |

**Who does what:** Tests 1–2 need a human to create the GCP project + run commands (guide: this doc). Test 3 is reading. Test 4 runs on a Mac. The team splits: one on Tests 1–2, one on Test 4, one on Test 3 + Discord + repo star (both required for entry).
