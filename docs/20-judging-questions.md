# 20 — The judging kit

Twenty questions a virtax engineer would ask, with the answers we rehearse. Each answer names the doc or the file that proves it, so a judge can check it in one click. The numbers live in [the numbers](16-numbers.md), with the command that measures each.

## About the system

**1. Why virtax? What does it give you that a process on a normal host does not?**

A point: the whole machine — memory, disks, and what its programs believe — frozen at one instant, while it runs. A process cannot give you that, and a container checkpoint does not know who talked to whom. Virtax gives both, and a host service (`src/gateway.ts`) that sits at the only way out and keeps the ledger. The undo is `virtax machine` work plus our ledger; nothing else could put a running program back to a moment with its beliefs included.

**2. What if the gateway dies in the middle of a hold?**

The ledger goes to disk before anyone hears of anything, and each step can be done again (doc 11, "The ledger"). A killed gateway is restarted, reads the ledger, and finishes what was left. We kill it on purpose: [kill-test 3](13-attack.md#kill-test-3-the-boxd-test-passes-thinly) kills the gateway and the undo at every step that matters, and the promises still hold. We also break [every call that we make to virtax](16-numbers.md#every-call-to-virtax-broken), in five ways each, against its in-memory control plane. What a crash cannot mend — a guessed HTTP 200 that the world has already answered differently — is named `unknown`, never guessed.

**3. What can't you undo?**

Anything that already left and did not go through us. What goes through the gateway is held, saved, and taken back by an undo; what does not — an agent's own questions to its model on a route named to be asked at once, for one — has left, and no undo takes it back (doc 18, "The hole for an agent's model"). We say this in the first paragraph of the README, not in a footnote. A guessed answer that a program already acted on is the case the rewind exists for: the machine goes back to the moment it asked, and hears the truth instead.

**4. Isn't this just VM snapshots?**

A snapshot is one half of one save. The other half is the ledger that knows which effects were held when, which machine heard which guess, and where a rewound machine's dead connections are — and the watcher that saves before any guess is heard, so a rewind to a point is also a rewind of everything said since ([doc 15](15-guess-and-rewind.md#how-it-works)). Snap with virtax and the machine is back; with us the outside world and the machine agree again afterwards. [Doc 19](19-a-belief-that-spread.md#prior-art) compares the parts with prior art.

**5. Who writes the guesses? Nothing checks them by machine.**

A person writes the guess in the route's config, and that hole is named, not papered over: a guess is right because a person says so ([the seven holes](18-security.md#the-seven-holes-and-which-are-closed), hole 2). What a machine could check, we check — the true answer comes back after a commit, and if it differs from the guess, the machines that believed the guess go back ([doc 19](19-a-belief-that-spread.md#how-it-works)). We chose open-and-named over automatic-and-silent.

**6. How far does this scale? The saves, the storage?**

A save of a small machine is a median 79 ms (GitHub's servers; ours, with a slower disk, 233 ms) ([doc 16](16-numbers.md#the-disk-matters)). The pool of 60 GiB holds about 150 of them, and `undo clean` reclaims the obsolete ones — by hand, which is [hole 7, mitigated, not closed](18-security.md#the-seven-holes-and-which-are-closed). One server is the scale we measured; several servers are out of scope and we say so ([doc 11](11-project-spec.md#out-of-scope)).

**7. Two machines act on the same wrong guess. Now what?**

Each goes back to just before it first could have heard of it — not to one shared instant ([doc 19](19-a-belief-that-spread.md#how-it-works)). The gateway knows who spoke to whom, because everything between machines goes through it ([doc 18](18-security.md#machines-that-talk-to-each-other)). In the four-machine run, three went back and the fourth, which had asked the warehouse something earlier and could not have heard, kept running ([doc 19](19-a-belief-that-spread.md#a-person-picks)).

**8. What was built during the hackathon, and what before?**

All of it, from 22 December 2026: the gateway, the ledger, the watcher, the kill-tests ([What is new](../README.md#what-is-new)). The ideas are older, and we cite them: holding output until it is saved is Remus (2008), running ahead on a guess is Speculator (2005) ([doc 19](19-a-belief-that-spread.md#prior-art)). Our part is the join at the edge of a whole running machine, and the attack on it.

**9. Who is really asking — the agent, or a fork of it?**

The machine is what we hold and rewind, not the process: a program's connection to the relay stays inside the machine, so it lives on in a copy ([how it is built](../README.md#how-it-is-built), the relay's row). A copy of a running machine is 204 ms against 1,271 ms for one from nothing ([doc 16](16-numbers.md#the-disk-matters)). A copy believes the guess its original believed, and is rewound for it ([doc 15](15-guess-and-rewind.md#a-copy-believes-the-guess-too)).

**10. What does the person still have to do? Can this run with nobody at the wheel?**

A person names the routes, and says yes, no, or pass. A no is one event: the effect never leaves, and the machine that asked is put back to the moment it asked ([doc 15](15-guess-and-rewind.md#a-person-says-no)). What a careless person lets through leaves; the person in our tests is a script that knows the truth, and we say so ([the promises' limits](../README.md#what-it-promises)).

## About the demo

**11. Which command do you run on the day, and what does it show?**

`demo/spread.sh` shows the four machines and a mistake that has spread; `demo/job.sh` shows an agent paying back eight customers while approval is pending; `demo/rehearse.sh` shows the stuck shop and its three copies ([See it](../README.md#see-it)). Every one runs on one server with one command, and the screen beside them only reads. The three-minute video is a replay of the same screen, not another system.

**12. Is the demo path the same one you rehearsed?**

Yes: the demo is a script, `demo/spread.sh`, that runs the same steps every time, and the video was cut from it. The person in it is a script that knows the truth, so a judge who asks to see it run sees exactly what the video shows, at the same pace or with `REHEARSE_PAUSE=1` at every beat ([doc 17](17-video-and-submission.md)).

**13. What if the bank's answer comes while you are saving the machine?**

The gate closes, the save happens, the gate opens, and nothing is logged while it is closed — so where exactly the point froze does not matter ([doc 11](11-project-spec.md#how-it-works)). An ordinary program whose request waits in that window gets its answer after the undo breaks the connection, as when any server breaks off ([doc 14](14-ordinary-programs.md)). Kill-test 3 kills the gateway at every step that matters and the promises still hold.

## About security and trust

**14. Root on the server can do anything here, can't they?**

Yes, and we say who that is: whoever is root, or in the server's `docker` group, can commit, stop machines, and delete saves ([doc 18](18-security.md#if-the-key-to-virtax-leaks)). Virtax's own key cannot make itself another one — we tried, and it was refused ([the run](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51430928427)). The system's promises are about what programs in machines can do; root is the person who installed them.

**15. The agent's machine reaches the gateway and nothing else. Prove it.**

Kill-test 3 asks from inside for an address outside, a name outside, and virtax's own API, and is refused each time ([doc 18](18-security.md#what-we-found-and-repaired)). The egress is closed by the network each machine gets, and the gateway is the one door. What a machine lies about — a path or a method that was not named — is held exactly as before ([doc 18](18-security.md#a-site-named-by-its-method)).

**16. What was the worst thing your own audit found?**

That the key to virtax sat on the command line, where `ps` showed it to everyone on the server, and that a program sending more than 256 KiB could miss the reason and hang ([doc 18](18-security.md#what-we-found-and-repaired)). Both are repaired, with the failing run linked. We planted fakes of nine kinds of secret first, so we know the search that found none of them works.

## About what comes next

**17. What would you build next?**

Close the holes we named and did not: reads that a route could pass at once instead of refusing ([hole 3](18-security.md#the-seven-holes-and-which-are-closed)), a pool that cleans itself ([hole 7](18-security.md#the-seven-holes-and-which-are-closed)), and a second server, so a whole cluster can be rewound and not one machine of it. The first two are days of work; the third is the real one.

**18. What is this not good for?**

Anything that is not HTTP or HTTPS through the gateway: SQL, SMTP, a database outside the machine ([doc 11](11-project-spec.md#out-of-scope)). A receiver's no also blocks everything behind it until a person says `undo pass` ([the promises](../README.md#what-it-promises), 8). And a guessed 200 must match the real status and body, so routes that answer in ways we cannot predict are named by hand or not guessed at all.

**19. What licence? Who may use this?**

There is no licence file yet, because during the hackathon the code is ours and the judges' to read; we will name one before anyone is asked to depend on it. Ask us at the demo and the answer will be a commit, not a promise. Nothing here stops a judge from cloning and running it today.

**20. Why should a jury that builds infrastructure care?**

Because the hard part is not the rewind, it is the agreement: the machine, the ledger and the outside world must say the same thing after a crash anywhere, and 532,904 simulated crashes on 100,000 random histories have not broken it ([doc 16](16-numbers.md), [the manifest](bench/runs/2027-01-01/manifest.md)). The ten promises in [doc 11](11-project-spec.md#the-promise) are each checked by a kill-test, and each kill-test's raw numbers are committed under `docs/bench`. That is the claim, and the command that measures it again is in the README.

## For the person with the server

The server was down when this was written, so the timed rerun is a checklist:

- [ ] `infra/up.sh && ./bench.sh` — one command, from a clean server; time it.
- [ ] The three demos, in order: `demo/spread.sh`, then `demo/job.sh`, then `demo/rehearse.sh`. Each on its own, each timed.
- [ ] Screenshots: the spread screen at the moment the machines go back; the shop that says `{"pid":11,...}` after the rewind; the last line of `bench.sh`, which says all tests passed.
- [ ] Put the timings and the screenshots where the video links to them, and say in the PR what was timed and on what disk.
