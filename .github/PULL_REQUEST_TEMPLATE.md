## What changed
<!-- One sentence. Plain words. -->

## Why
<!-- The issue this closes, or the reason it exists. -->
Closes #

## How it was verified
- [ ] `npm run check` green
- [ ] `npm test` green (100/100 as of this template's writing)
- [ ] If it touches the demo path: `demo/rehearse.sh` run once, clean
- [ ] If it touches timings or numbers: re-measured and recorded in `docs/bench/`
- [ ] If it touches infra: `terraform validate` + a dry-run of the affected command

## Review layers
- [ ] CI (virtax workflow): installs a real virtax from nothing and runs the demo
- [ ] CI (agent workflow): a stand-in answers for the model so a PR never costs money or holds a key
- [ ] Human review: at least one teammate who did not write the code approves
- [ ] Agent review: a subagent re-reads the diff for what tired eyes miss (see REVIEW.md)

## Honesty checks (the entry's whole claim rests on these)
- [ ] Nothing leaves a machine that a person did not commit
- [ ] No secrets in the diff (keys, tokens, `.virtax-state/` contents)
- [ ] Numbers in the README still match what the code measures
