# 03 — Competition & Landscape

Researched 22 Dec 2026 (day 2 of the hackathon).

## What virtax is (technically)

- A **source-available virtualization platform**: Rust VMM on Linux KVM, with orchestration, storage, and networking under one API. Built by boxd from the tech that runs its own sandbox product ("millions of sandboxes").
- **Four primitives — the whole API surface:**
  - **Machine** — a microVM (from an OCI image, or full OS via UEFI)
  - **Disk** — detached copy-on-write block storage (NVMe-over-TCP pool, or S3/GCS)
  - **Network** — eBPF-enforced private networks, per-machine egress rules (live-changeable, `--none` kill switch)
  - **Point** — a snapshot of a *running* machine, including memory. Clone-from-point is usable in ~0.09–0.27s.
- Also: hibernate (0.16s) / wake (0.09s), wake-on-request, live migration (~18ms pause), **pins** (start without touching the storage pool), host/guest services with lifecycle hooks, write-only secrets manager, gRPC Control API, `vx` CLI.
- **Constraints:** no GPU passthrough (roadmap only), no USB/audio passthrough. Kernel ≥ 6.17 required (their CoW kernel module).

## How it compares

| | virtax | Firecracker | QEMU/libvirt | Proxmox |
|---|---|---|---|---|
| Scope | Full platform (VMM + orchestration + storage + network) | VMM only | VMM + glue | Full platform, heavier |
| Snapshot **with memory** + fast clone | Built-in primitive | DIY | DIY (CRIU) | Mostly absent |
| Live migration | Built-in, ~18ms | No | Yes, slower | Yes |
| OCI image → VM | Native | DIY | DIY | No |

Firecracker's official orchestration helpers are archived — the "build on Firecracker" lane is officially abandoned, which is part of virtax's pitch.

## What others are ALREADY building (observed on GitHub, day 2)

| Project | What it is | Implication |
|---|---|---|
| 2× Python SDKs | Exactly the roadmap suggestion | **Crowded, low ceiling** |
| Branchable Postgres | CoW forks + wake-on-connect + guest hooks | Strong precedent; DB lane has a front-runner |
| Preview-environment forks | Fork-based app tooling | Fork-apps lane crowding |
| eBPF abuse classifier | Shadow-fork quarantine | Only eBPF entry so far |
| 3× install/CI probes | "Does virtax run here?" | People are still fighting the environment |

## Again on 25 December

We read the lists and searched the READMEs of 43 entries. At least 26 speak of copying machines again and again. Several copy or save whole groups of machines at one instant, and at least one keeps the
best of eight copies. Copying alone no longer sets anyone apart. We found none that follows which machine heard what from which, and that is why we propose [a higher target](19-a-belief-that-spread.md).
We searched by words and did not read them all in full, and entries that are not public we cannot see.

## Crowding forecast

| Lane | Crowding | Verdict |
|---|---|---|
| Language SDKs | HIGH (2 entries on day 2) | Avoid as headline |
| Apps on top (fork-based) | HIGH | Differentiate or avoid |
| Host/guest services | MEDIUM | Underrated, low glamour |
| Installers | MED-LOW | Weak demo, scaffolding only |
| Integration points | LOW | Highest differentiation, highest risk |

## The under-exploited primitives (the actual gaps)

1. **Pins** — machines that start without touching the storage pool
2. **Hibernate / wake-on-request** — scale-to-zero with ~0.1s wake
3. **Live migration** — almost nobody demos it, and it's a spectacular demo
4. **Rollback + traffic switch** — instant state reset
5. **Managed Kubernetes in VMs** — the literal roadmap example nobody touched
6. **Sandboxed multi-tenancy** — per-task/per-user VMs with enforced egress ← *our pick*
