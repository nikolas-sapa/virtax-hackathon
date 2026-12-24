# 17 — The video and the submission

Written on 23 December 2026. The video may last three minutes. The judges look at the engineering, not at the presentation, so we show the
real system running and say what is hard about it. A screen recording is fine: [the rules](../sources/hackathon-page.md) say so.

## Before you record

1. On the server: `REHEARSE_PAUSE=1 demo/rehearse.sh`. **The first Enter comes about a minute after the setup**, and on a new server
   the setup installs virtax first. None of that is worth watching, and it can show a key. Start recording at the first `Press Enter`.
2. From your own computer: `ssh -L 8090:127.0.0.1:8090 SERVER`, then open `http://127.0.0.1:8090`. Make the window wider than 1100 pixels, or the
   columns go below each other.
3. Put the screen on top and the terminal below it, with large letters. Close everything else, and turn notifications off.
4. Do one whole run without recording. Then record. If a run fails, find out why: do not cut around it.
5. Before you upload, watch it once only for secrets: no key, no token, no `.virtax/env`, no e-mail address.

## What to show and say

The live part takes about 30 seconds with our own fixes, measured on a GitHub server on 23 December. The rest is time to talk, at each Enter. Real
AI models will take longer: how long, we do not know yet.

| Time | On the screen | Say |
|---|---|---|
| **0:00** | The first Enter is waiting. `16 orders`, `jammed`. The payment log says 0 | "This shop is stuck. It has 16 orders, only in its memory. If we restart it, they are gone. It charges real cards, so a wrong fix costs real money. It runs in a virtax machine that can reach only our gateway. The shop was told 'paid' for the first ones. That is a guess. The payment company has heard nothing." |
| **0:30** | Press Enter. Three columns appear and fill. The three lines with the verdicts | "We copy the running machine three times. Same process, same memory. Each copy gets another fix. Restart: the orders are lost. Charge again: some people pay twice. The third one is right. And still, nothing has left." |
| **1:15** | Press Enter. The payments begin. `it was killed after 3 payments` | "We keep the third, and its payments go out. Now we kill our own gateway in the middle. It starts again, reads what it wrote to disk, and goes on. Nobody is charged twice." |
| **1:40** | It goes on by itself. The kept copy says `put back once`. `"declined":[12]` | "Now a card is really declined. But the shop was told 'paid' long ago, and has sent that parcel. So the machine goes back to the moment it asked, by itself. The same process hears 'declined' this time. What it did after the wrong answer never left. A processor does this when it guesses wrong. We do it with a whole machine." |
| **2:10** | Press Enter, and once more for the companies' logs. The rest goes out. 15 payments, 1 declined, all lines `PASS` | "A person looks again and releases the rest. The payment company's own log is the judge: 15 payments, one declined, no parcel for that order." |
| **2:30** | The README: the numbers, then the limits | "The hard part is that the machine and the world must agree, whatever dies. We tested that with a hundred thousand random histories and half a million crashes. What it cannot do: take back what was sent, or save one machine more than 63 times. One command shows this demo on your server." |

**When real AI models write the fixes** (`AGENT=yes`), say at 0:30: "An AI agent works in each copy, each a different model. It sees the shop's
status and the goal, and has to find the repair." Then read out the verdicts that are really on the screen: they can differ from the ones above.
In two of [four runs](16-numbers.md#with-real-ai-models) Haiku killed its own shop. If that happens, say: "This one made every charge right, and then killed the shop. All orders are gone. It was a copy, so
we lost nothing." If all three are right, say so. **If no real model ran, say:** "These three
fixes are scripts of ours." Never let it look like more.

Read the numbers from the screen, not from this page. How many were served before the jam is different in every run.

## What we hand in

The form is at `virtax.dev/hackathon/submit`. We have not seen its fields yet. The rules ask for a public repository with a README, and a video.

**Name:** Undo for AI agents

**In one sentence:** Let an AI act on the real world: nothing it sends leaves its virtax machine until you say so, and an undo puts the machine back,
memory included.

**In short:**

> An AI agent works in a virtax machine that can reach only our gateway. The gateway is a virtax host service. It holds every request, and ties each one
> to the checkpoint that it depends on. You copy the running machine, let another fix run in each copy, and keep the one that is right. The
> others never happened, inside the machine or outside it.
>
> Programs that need an answer at once get a guess, after their machine was saved. If the true answer is another one, the machine goes back to the
> moment it asked, by itself, and the same process hears the truth. The programs need no change.
>
> The hard part is to keep a machine's saves and the outside world in agreement while things crash. We kill the gateway and the undo at
> every step, on a real virtax, and check 100,000 random histories. One command shows the demo: `demo/rehearse.sh`. Another runs all
> of our tests on virtax again: `./bench.sh`.

**What was made during the hackathon:** all of it, from 22 December 2026.

## Before you press send

- [ ] All three are in `#virtax-hackathon` on the Discord, and have starred `boxd-sh/virtax`
- [ ] The repository opens in a private window, and the README's picture shows
- [ ] The video opens in a private window, is under 3:00, and all three have watched it to the end
- [ ] What the video says of the AI is true of the run that it shows
- [ ] The tests on `main` are green
- [ ] A screenshot of the confirmation is in issue #24

We submit on 30 December, in the evening. The last hand-in counts, so we can hand in again until 2 January, 23:59 CET: 00:59 on the 3rd in Athens.
