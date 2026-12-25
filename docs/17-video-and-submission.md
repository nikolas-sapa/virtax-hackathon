# 17 — The video and the submission

Written on 25 December 2026 for the demo that the three of us chose, `demo/job.sh`. If [the group of machines](19-a-belief-that-spread.md) is ready by the freeze, its demo
([#100](https://github.com/nikolas-sapa/virtax-hackathon/issues/100)) needs a script of its own, and this one is what we fall back on. The video may last three minutes. The judges look at the engineering, not at the
presentation, so we show the real system running and say what is hard about it. A screen recording is fine: [the rules](../sources/hackathon-page.md) say so.

## Before you record

1. On the server, with the key in a file outside the repository that only you can read:
   `ANTHROPIC_API_KEY=$(cat ~/KEY_FILE) AGENT=yes REHEARSE_PAUSE=1 demo/job.sh`. The setup comes first. None of it is worth watching, and it can show a key.
   **Start recording at the first `Press Enter`.**
2. From your own computer: `ssh -L 8090:127.0.0.1:8090 SERVER`, then open `http://127.0.0.1:8090`. Make the window wider than 1100 pixels, or the two halves go
   below each other.
3. The screen fills the picture. The terminal can stay out of it: it only waits for Enter. Close everything else, and turn notifications off.
4. Do one whole run without recording. Then record. If a run fails, find out why: do not cut around it.
5. Before you upload, watch it once only for secrets: no key, no token, no `.virtax/env`, no e-mail address of a real person.

## What to show and say

The times are what we expect from [ten real runs of other jobs](16-numbers.md#a-job-with-traps): the AI needs 66 to 88 seconds for the whole job, and less for what it does
again. Ten whole jobs took 110 to 246 seconds, with nobody talking. This one took 136 seconds with a real AI, in [one run on a GitHub server](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51806392378). Our own server is slower, and there it was not timed with one. If the whole is longer than three minutes, play the AI's work faster and write "4x" on the picture. Never cut a part out.

| Time | On the screen | Say |
|---|---|---|
| **0:00** | "Waiting for the job to start". Eight names on both halves | "This shop charged eight customers twice. An AI has to pay them back, and write to each. Today such an agent either asks a person at every step, or it can do real damage. Ours does neither. On the left you see what the AI believes. On the right, what the bank and the mail company have really written down." |
| **0:20** | Press Enter. The left half fills, line by line. The right half stays "Nothing yet" | "This is Claude Code. We did not write it, and it does not know about us. It runs in a virtax machine that can reach only our gateway. It asks the bank to pay, and hears 'paid' at once. That is a guess. Before each guess we save the whole running machine. The AI goes on, and nothing has left." |
| **1:25** | "The AI says that it has finished" | "It thinks that it is done. On the right: nothing. Now a person looks at all of it once. This customer took a voucher. The AI could not know that." |
| **1:35** | Press Enter. The band turns yellow, and the left half empties from below, up to that customer | "We say no to one payment. The machine goes back to that moment, in less than a second. The process, the files and the AI's memory of the talk. This time it hears 'no', and why. The customers before that it still remembers, so it does only the rest again." |
| **2:05** | Press Enter. Payments appear on the right. Then the yellow band again: the bank said no | "Now the person says yes, and it all leaves. But the bank refuses one, long after the AI wrote 'paid' to that customer. That e-mail was still in our hands. The machine goes back again, by itself, and the AI writes the truth instead." |
| **2:35** | Press Enter. "Done. Both sides say the same" | "Both sides say the same. A processor does this when it guesses wrong: it throws away what it did too early. We do it with a whole machine, and with the outside world." |
| **2:45** | The README: the numbers, then the limits | "The hard part is that the machine and the world must agree, whatever dies. We tested it with a hundred thousand random histories and half a million crashes. What it cannot do: take back what was sent. And the person in this demo is a script of ours." |

**What must be true of what we say:**

- **The person is a script.** Say it. It knows the truth, so it stands for a careful person.
- **The bank and the mail company are ours too.** They are small programs that keep a log. No real money moves.
- **The job is one that we chose**, so that both noes come near the end. Ten others were new in every run.
- If the AI makes a mistake of its own, the person says no to that as well, and the machine goes back once more. Say what is on the screen.
- **If no real model ran, say:** "A stand-in of ours plays the AI here, and makes every mistake on purpose." Never let it look like more.
- Read the numbers from the screen, not from this page.

If the AI is away on the day, the same command without `AGENT=yes` runs the same job with the stand-in. It falls into the traps in the files as well, so the machine goes
back six times and not twice. The whole job took two minutes in [one run on a GitHub server](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51795723592). The table above does not fit then: say what the yellow band says. The first demo, the stuck shop, is still there: `demo/rehearse.sh`.

## What we hand in

The form is at `virtax.dev/hackathon/submit`. We have not seen its fields yet. The rules ask for a public repository with a README, and a video.

**Name:** Undo for AI agents

**In one sentence:** An AI agent that never waits for approval, and never does harm without it: it runs ahead on guessed answers, and when one was wrong
its whole virtax machine goes back, memory included.

**In short:**

> An AI agent works in a virtax machine that can reach only our gateway, which is a virtax host service. The gateway holds every request, ties it to the
> save of the machine that it depends on, and answers with a guess at once. So the agent never waits, and nothing has left.
>
> A person looks at everything once, and says yes or no. When the person or the real receiver says no, the running machine goes back to the
> moment it asked, by itself, and the same process hears the truth. What it had asked for since then never leaves. The agent is Claude Code, unchanged. Ordinary
> programs work the same way.
>
> The hard part is to keep a machine's saves and the outside world in agreement while things crash. We kill the gateway and the undo at
> every step, on a real virtax, and check 100,000 random histories. One command shows the demo: `demo/job.sh`. Another runs all
> of our tests on virtax again: `./bench.sh`. You can also copy a running machine, let another fix run in each copy, and keep the one that is right.

**What was made during the hackathon:** all of it, from 22 December 2026.

## Before you press send

- [ ] All three are in `#virtax-hackathon` on the Discord, and have starred `boxd-sh/virtax`
- [ ] The repository opens in a private window, and the README's picture shows
- [ ] The video opens in a private window, is under 3:00, and all three have watched it to the end
- [ ] What the video says of the AI is true of the run that it shows
- [ ] The tests on `main` are green
- [ ] A screenshot of the confirmation is in issue #24

We submit on 30 December, in the evening. The last hand-in counts, so we can hand in again until 2 January, 23:59 CET: 00:59 on the 3rd in Athens.
