# 02 — The Judges

The panel is "the virtax team" — the people who built the platform. Researched 22 Dec 2026 from primary sources (their code, commits, blogs, funding announcements).

## The people

### Laurentiu Ciobanu — co-founder & CTO (the primary technical judge)
- GitHub: [@laurci](https://github.com/laurci) (Bucharest). Wrote **~5,788 of the repo's ~5,840 contributions** — virtax is overwhelmingly his code.
- Wrote the VMM in Rust on KVM, the kernel module in **Zig + C** (replaced userfaultfd because it was "10× too slow" — 2µs vs 22µs per page fault), and a custom `import_cow_range(2)` syscall for cross-process copy-on-write.
- Past: ex-CTO of Sessions and Webmarc; built lttle.cloud (community-hosted cloud).
- Side projects: an eBPF JIT ("unhinged and stupidly fast"), a Brainf*ck JIT, an HTTP server hand-written in x86 machine code, a Kubernetes manifest generator (117★).
- Interests: virtualization, kernel internals, eBPF, JIT compilers, LLVM, Rust. Hobbies: electronics/PCB design, 3D printing, sumo robots.

### Michiel Voortman — co-founder (CPO)
- GitHub: [@MichielMAnalytics](https://github.com/MichielMAnalytics) (Amsterdam). Bio: "Co-founder of Boxd. **2:42 marathoner**". Location field: "bare metal".
- Owns the measurement culture: published open benchmark results including "the rows where we lose".

### Hidde Kehrer — co-founder & CEO
- Writes the policy-facing posts (EU AI Act, data privacy, self-hosting in Europe). No public GitHub found.

### The engineering team
- **Stefan Ghegoiu** (@ghegoiu1) — self-host installer (Python), SDKs
- **Alexandru Jonny Șerban** (@fangg19) — Rust/TypeScript
- **hidden-salmon** — 3rd-largest contributor; test harnesses

## What this panel values (read from their code, docs, and blog)

1. **Measurement as a moral stance.** Their performance docs give every number a median, a slowest, and the number of runs; they name the exact hardware and build hash. Michiel's benchmark post includes the rows where they lose. **Unsourced performance claims get no respect.**
2. **Honest negatives.** Their own posts say "this was not faster, and we do not claim it is." A README that admits what didn't work is a feature, not a weakness.
3. **Drop-a-level engineering.** They wrote a kernel module to save 20µs. An entry that itself drops a level (guest services, eBPF, kernel-adjacent work) reads as native to them; an entry that only calls the API reads as a wrapper.
4. **Proven mechanisms over clever reimplementation.** Their custom syscall is deliberately "Linux's own `dup_mmap()`, narrowed" — reuse what works.
5. **Plain, precise prose.** Commit messages are full descriptive sentences. Docs are intellectually fair even to tools they rejected.
6. **Working demos over decks** — the rules require a video of the thing actually running.

## "What impresses this judge panel" — one line

> Numbers you can reproduce with one command, honesty about what fails, and evidence you understood how the platform works under the hood.
