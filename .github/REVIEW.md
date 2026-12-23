# How we review

Four layers, in the order a change meets them. Each catches what the one before it cannot.

## 1. CI — the machine's opinion (before a human looks)
- **virtax workflow**: installs a real virtax on a clean runner from nothing, then runs the demo. If a fresh machine cannot run us, the PR is wrong — no discussion.
- **agent workflow**: a stand-in answers for the model so a PR never costs money or holds a key. It proves everything *around* the model: the relay, the ledger, the gateway's hold.
- **bench workflow**: re-measures every number the README claims. A number that drifts without its commit saying so fails here first.

## 2. Agent review — the second pair of eyes
A subagent re-reads the diff against the checklist above, hunting what tired eyes miss: a secret that CI's mask missed, a number the README states that the code no longer measures, a path where a request could leave without a person's yes. The agent's findings are comments, not verdicts — a human closes them.

## 3. Human review — the owner's opinion
At least one teammate who did not write the code approves. The reviewer owns the question the others cannot ask: **is this the simplest thing that honestly does the job?** Our own taste rule applies: if a reviewer says a piece is too clever, the writer simplifies it — no argument, no negotiation.

## 4. The honesty gate — the one no machine can pass
The entry's whole claim is: *nothing leaves a machine that a person did not commit.* Before any merge, someone reads the diff and answers one question in their own words: **could this change let an effect reach the world without a person saying yes?** If the answer is not an immediate no, the PR waits until it is.
