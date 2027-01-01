# How these numbers were made

**Date.** 1 January 2027, from 12:01 to 12:08 UTC.

**Machine.** A MacBook Air with an Apple M3 and 8 cores, macOS 27.0.1, Node 26.11.1. No virtax: both
tests need no server, so they run anywhere.

**Command.** One seed at a time, one after the other. The histories, as [`bench.sh`](../../../../bench.sh) runs them:

    HISTORIES=25000 SEED=1000000 node --test --test-reporter=tap test/histories.test.ts
    HISTORIES=25000 SEED=2000000 node --test --test-reporter=tap test/histories.test.ts
    HISTORIES=25000 SEED=3000000 node --test --test-reporter=tap test/histories.test.ts
    HISTORIES=25000 SEED=4000000 node --test --test-reporter=tap test/histories.test.ts

and the group, the same seeds of 18,000:

    HISTORIES=18000 SEED=1000000 node --test --test-reporter=tap test/group.test.ts
    HISTORIES=18000 SEED=2000000 node --test --test-reporter=tap test/group.test.ts
    HISTORIES=18000 SEED=3000000 node --test --test-reporter=tap test/group.test.ts
    HISTORIES=18000 SEED=4000000 node --test --test-reporter=tap test/group.test.ts

**Seed list.** 1000000, 2000000, 3000000 and 4000000: 25,000 histories and 18,000 group histories from
each, 100,000 and 72,000 in all.

**Files.** `00-histories.json` and `group-histories.json` are the results. `raw/seed-*.json` and
`raw/group/seed-*.json` are what the tests themselves printed for each seed, and `tap-*.txt` is
everything they said. Every test passed: `# fail 0` in each.
