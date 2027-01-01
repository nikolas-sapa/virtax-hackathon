# 21 — The four papers this stands on

Before the video, we read the four papers a judge is most likely to know. For each: what it does, and what we do that it does not. If one of them already does all of ours, we say so here at once.

We read three of them as documents we fetched during the hackathon: [Tapus and Hickey 2006](https://www.usenix.org/legacy/events/hotdep06/tech/prelim_papers/tapus/tapus_html/index.html), [Nightingale et al. 2005](https://web.eecs.umich.edu/~pmchen/papers/nightingale05.pdf), and [Li et al. 2026](https://www.usenix.org/conference/osdi26/presentation/li-tianyu). For the fourth, [Strom and Yemini 1985](https://dl.acm.org/doi/10.1145/3959.3962), the full text is behind ACM's paywall, so we worked from its record and the accounts of it in later papers, and kept our claims about it thin.

## Optimistic recovery, 1985

[Strom and Yemini, *Optimistic Recovery in Distributed Systems*, ACM Transactions on Computer Systems 3(3), August 1985](https://dl.acm.org/doi/10.1145/3959.3962).

Processes keep going while a dependency ledger of who heard from whom is kept behind them. After a failure, the ledger says which processes hold orphaned state, and those processes go back, with checkpoints and message replay, until the whole system is consistent again. Recovery needs no synchronisation up front; the bill is paid after the fact.

This is the oldest idea we build on, and the shape of our group undo is theirs: follow who heard from whom, and send the listeners back. What we add is where the line is drawn. Their recovery unit is a process; ours is a whole running machine, memory included, captured by the virtax platform and put back from a checkpoint. And their rollback answers a machine failure. Ours also answers a lie: the bank refuses the card, or a person says no, and every machine that could have heard the guess goes back, on our ledger, even though nothing crashed.

## Speculator, 2005

[Nightingale, Chen, and Flinn, *Speculative Execution in a Distributed File System*, SOSP 2005](https://web.eecs.umich.edu/~pmchen/papers/nightingale05.pdf).

A Linux kernel layer lets a process run ahead on a prediction while its output is held. If the prediction proves right, the output leaves; if not, the process is put back to a checkpoint and the work is done again. On NFS and the Blue File System, this hides I/O latency and roughly doubles throughput on their benchmarks.

The kernel blocks what would escape until a speculation is proven; we hold what escapes at all. Our gateway keeps a payment or a shipment from leaving until a person commits it, because a sent request cannot be taken back by any rollback. And where Speculator predicts a file system result to go faster, our predictions go the other way: we guess a reply so the agent need not wait, and then pay for a wrong guess with a full rewind of the machine, from a checkpoint the virtax platform saved.

## Speculations, 2006

[Tapus and Hickey, *Speculations: Providing Fault-tolerance and Recoverability in Distributed Environments*, USENIX HotDep 2006](https://www.usenix.org/legacy/events/hotdep06/tech/prelim_papers/tapus/tapus_html/index.html).

Speculation becomes a language primitive that crosses machines. A computation runs on an assumption, and the fact that it is speculative travels with every message it sends, so a rollback on one machine drags the listeners back too. Results commit when the assumption holds, and abort when it fails.

This is the closest of the four. The trace of who heard from whom, and the group rewind that follows it, is their mechanism, carried over message passing; ours is carried by a single ledger in our gateway, fed by the relays inside each machine. They need the program written on their primitives; our programs are ordinary ones — Claude Code, `curl`, Python — that call ordinary HTTP and know nothing of us. What they give up to the language, we buy with the gateway, and with the platform's checkpoints underneath.

## libDSE, OSDI 2026

[Li, Chandramouli, Bernstein, and Madden, *Distributed Speculative Execution for Resilient Cloud Applications*](https://www.usenix.org/conference/osdi26/presentation/li-tianyu), [arXiv:2412.13314](https://arxiv.org/abs/2412.13314).

A framework for cloud services written on message passing, atomic code blocks, and lightweight threads. The runtime elides synchronous persistence and, on failure, repairs the state reactively, which they measure as up to an order of magnitude less latency than durable execution systems that save before they answer.

Their bet is the opposite of ours at the boundary. They ask the service to be built on the framework, in its model of messages and atomic blocks, and win on latency; we ask for no change to the program at all and sit at the edge of the whole machine, checkpointed by virtax, so an unmodified agent — its memory included — goes back while the machines that never heard keep running. Their bet fits a service written for it. Ours fits anything that speaks HTTP, and costs the capture.

## Where our entry sits

All four answer the same question with the same first move: write down who heard from whom, and undo along that line. Strom and Yemini did it for processes after a crash, Speculator for file system calls in one kernel, libDSE for cloud services on a framework, and we do it for whole running machines whose only door is our gateway, where a person's no lands as hard as a crash. We claim no absence in this line of work; we claim a join — VM capture, speculation across machines, and a human veto in one system on real virtax — and the numbers in [doc 16](16-numbers.md) are what we measured holding it.
