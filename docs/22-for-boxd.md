# 22 — For boxd: what would make this faster and safer inside virtax

We are the team that built the undo gateway on top of your platform for this
hackathon. Every hour we spent against virtax left a note somewhere. These are
the places where the platform itself, not our code, was what slowed us down or
left something behind. Each item says what we hit and where it is written down,
what it cost us, and the smallest change in virtax that would have fixed it.
All numbers are ours, measured as [doc 16](16-numbers.md) describes.

1. **A full pool waits in silence.** When the storage pool has no room left, a
   save never ends and virtax says nothing while it waits
   ([src/controller.ts:29](../src/controller.ts), [src/controller.ts:42](../src/controller.ts)). On a 20 GiB pool, 17 of 20
   runs of [kill-test 9](15-guess-and-rewind.md#what-it-does-not-do) had writes
   waiting for room, and now and then a machine could not be stopped; all of
   them passed, so only a missing number gave it away
   ([docs/15-guess-and-rewind.md:136](15-guess-and-rewind.md)). Cost: we built our
   own check, which reads the pool's figures before every save and says loudly
   how much room is left, naming `undo clean` ([src/controller.ts:234](../src/controller.ts)).
   Smallest change: a save that waits for room should say so, and say how much
   room is left, instead of waiting without a word.

2. **A save books what it does not write.** Each save books 200 MiB of the pool
   ([src/controller.ts:43](../src/controller.ts)) and writes far less: in one
   measurement 13.8 GiB were booked where the pool's file was 2.1 GiB
   ([docs/15-guess-and-rewind.md:134](15-guess-and-rewind.md)). Cost: a 60 GiB pool
   holds about 150 saves of all machines together, so long work needs a large
   pool and `undo clean` by hand ([docs/15-guess-and-rewind.md:187](15-guess-and-rewind.md)).
   Smallest change: book what the save actually writes, and the same pool holds
   ten times the work.

3. **The 63-save cliff.** Up to virtax 0.1.19, a machine could be saved 63
   times and the next save never ended ([docs/15-guess-and-rewind.md:132](15-guess-and-rewind.md)).
   Cost: every agent run of ours saves its machine tens of times, so anything
   long hit the cliff. 0.1.20 removed the limit, and we verified it there: 80
   saves in 15.5 s on one machine, 25 December
   ([docs/15-guess-and-rewind.md:133](15-guess-and-rewind.md)). Nothing to change;
   named so the class of limit is on the list, because our whole design pays
   per save.

4. **Save latency is the floor under every guess.** A program gets its guess
   only after its machine was saved ([docs/15-guess-and-rewind.md:190](15-guess-and-rewind.md)),
   so a guess costs at least one save. Under load that save took 301 to 364 ms
   at the median, 2.4 to 3.1 saves a second, while a `vx machine capture`
   during the same traffic took 73 to 224 ms, 6.0 to 11.5 a second
   ([docs/16-numbers.md](16-numbers.md), kill-test 16). A slow disk turned saves
   into 11.6 to 18.3 s and failed runs ([16-numbers.md](16-numbers.md), "The disk
   matters"). Cost: the save, not the gateway, is what the agent waits for.
   Smallest change: make the save usable as a restore point at what a capture
   costs — a point to fork from that an undo can go back to. The capture is
   already the cheaper number on our runs.

5. **A fleet needs one worker with room for all of it.** On a 16 GiB GitHub
   runner, 18 and 25 machines of 1 GiB ran; 37 were refused with virtax's own
   line, `no worker has room for the machine`, and 113 were refused too
   ([docs/16-numbers.md](16-numbers.md), "The demo fleet"). Cost: our 100-machine
   run waits on a server whose single worker has room for 113 machines. Nothing
   in virtax spreads a fleet over several workers. Smallest change: let
   machines of one cluster land on more than one worker, or make the refusal
   say what the room was, so a caller can size the run before it starts.

6. **A create that arrives late is made twice.** When the connection breaks
   during a create and the request still arrives a second later, a caller that
   looks before trying again finds nothing, asks again, and has two: made twice
   20 of 20 times, on virtax 0.1.21 and 0.1.30, for networks and disks alike;
   found 20 of 20 when only the answer was lost
   ([docs/16-numbers.md](16-numbers.md), "A create that arrives late";
   [upstream/lost-create.ts](../upstream/lost-create.ts)). Cost: our crash tests left
   networks and disks that nobody knew of ([docs/18-security.md](18-security.md),
   "Every call to virtax, broken"), and a create takes no key or name of the
   caller's, so nobody can make the retry safe. Smallest change: let create
   take an idempotency key, as the asks that go out at once in our gateway do
   ([docs/18-security.md](18-security.md), hole 6).

What we did not hit, we do not list. If any of these is already on your list,
say so and we will take the item off ours.
