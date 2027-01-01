# 17 — The video and the submission

The video shows `demo/spread.sh`, since 26 December 2026: [four machines](19-a-belief-that-spread.md), a false belief that spreads through them, and a person who picks which one it is
([#100](https://github.com/nikolas-sapa/virtax-hackathon/issues/100)). `demo/job.sh`, with one machine and eight customers, is what we fall back on, and its script is
[further down](#the-script-for-one-machine). The video may last three minutes. The judges look at the engineering, not at the
presentation, so we show the real system running and say what is hard about it. A screen recording is fine: [the rules](../sources/hackathon-page.md) say so.

## Before you record

1. On the server, with the key in a file outside the repository that only you can read:
   `ANTHROPIC_API_KEY=$(cat ~/KEY_FILE) AGENT=yes REHEARSE_PAUSE=1 demo/spread.sh`. The setup comes first. None of it is worth watching, and it can show a key.
   **Start recording at the first `Press Enter`.**
2. From your own computer: `ssh -L 8090:127.0.0.1:8090 SERVER`, then open `http://127.0.0.1:8090`. Make the window wider than 1100 pixels, or the columns go
   below each other.
3. The screen fills the picture. The terminal can stay out of it, but for the moment of the pick: show there that you type the number. Close everything else, and turn notifications off.
4. Do one whole run without recording. Then record. If a run fails, find out why: do not cut around it.
5. Before you upload, watch it once only for secrets: no key, no token, no `.virtax/env`, no e-mail address of a real person.

## What to show and say

With a real AI this took about 49 seconds from the AI's start to the end, with nobody talking, in [one run on a GitHub server](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51982633624). Our own server is slower, and there it was not run yet. If the whole is longer than three minutes, play the AI's work faster and write "4x" on the picture. Never cut a part out.

| On the screen | Say |
|---|---|
| "Waiting for the four machines", then four names, three orders, and nothing in them | "This is a small bicycle shop, in four virtax machines. In the first works Claude Code. We did not write it. In the others are three ordinary programs: a warehouse, a buyer, a workshop. None of them knows about us. On the right is what the bank and the others outside have really written down." |
| Press Enter. The boxes come, from left to right. "Is being saved, and waits" shows now and then | "The AI charges a card and hears 'paid' at once. That is a guess: we have not asked the bank. It tells the warehouse, the warehouse packs. It was the last bicycle, so the buyer orders a new one. The news travels, and before a machine hears of a guess, we save it as it runs. That is the short wait you see. The bank and courier logs are still empty. Model calls go out immediately." |
| "Every machine believes that all is paid" | "Now everything has happened, and all four believe it. Let's make one of these payments false. Which one? I pick now, and I tell only the bank." |
| Type the number in the terminal. That row turns yellow, and what came after it gets a yellow line | "The helmet. Yellow is what is false: the shop believes it, and the warehouse has packed it. The repair is true, but it came from an AI that believed something false, so it counts too. The buyer never could have heard. We ask nobody: this follows from who spoke to whom." |
| Press Enter. Payments appear on the right, then the yellow band, and the yellow boxes go | "A person says yes to everything. The bicycle is paid, and its parcel leaves. Then the bank says no to the helmet. Every machine that could have heard goes back, by itself, to just before it did: its memory, its files, and the AI's memory of the talk. The buyer never stops." |
| "Refused" in the shop. The repair comes again | "The same AI, in the same conversation, now hears the truth, as if it had never heard anything else. It tells nobody about the helmet, and does the repair again." |
| Press Enter. "Done. Every machine believes what is true" | "No courier was called for the helmet, and nobody had to call anybody back. Pick another one, and other machines go back." |
| The README: the table of the three ways, then the limits | "If you only send the shop an error, two machines still believe it, and a parcel has left. If you put everybody back, good work is lost. We tested ours with random crashes at every step. What it cannot do: take back what was sent." |

**What must be true of what we say:**

- **The three programs, the bank and the others outside are ours.** They are small. No real money moves, and no courier comes.
- **The pick is real.** The test plays all three, and the command that shows the demo on GitHub picks one by chance. If you want to show it, run it twice.
- **If no real model ran, say:** "A stand-in of ours plays the AI here." Never let it look like more.
- Read the numbers from the screen, not from this page.

If the AI is away on the day, the same command without `AGENT=yes` shows the same with the stand-in.

## The script for one machine

For `demo/job.sh`, if the four machines fail us. It says why an agent needs this at all: a job with traps, and an AI that never waits.

The times are what we expect from [ten real runs of other jobs](16-numbers.md#a-job-with-traps): the AI needs 66 to 88 seconds for the whole job, and less for what it does
again. Ten whole jobs took 110 to 246 seconds, with nobody talking. This one took 136 seconds with a real AI, in [one run on a GitHub server](https://github.com/nikolas-sapa/virtax-hackathon/actions/runs/51806392378). Our own server is slower, and there it was not timed with one. If the whole is longer than three minutes, play the AI's work faster and write "4x" on the picture. Never cut a part out.

| Time | On the screen | Say |
|---|---|---|
| **0:00** | "Waiting for the job to start". Eight names on both halves | "This shop charged eight customers twice. An AI has to pay them back, and write to each. Today such an agent either asks a person at every step, or it can do real damage. Ours does neither. On the left you see what the AI believes. On the right, what the bank and the mail company have really written down." |
| **0:20** | Press Enter. The left half fills, line by line. The right half stays "Nothing yet" | "This is Claude Code. We did not write it, and it does not know about us. It runs in a virtax machine that can reach only our gateway. It asks the bank to pay, and hears 'paid' at once. That is a guess. Before each guess we save the whole running machine. The AI goes on, and the bank has received nothing." |
| **1:25** | "The AI says that it has finished" | "It thinks that it is done. On the right: nothing. Now a person looks at all of it once. This customer took a voucher. The AI could not know that." |
| **1:35** | Press Enter. The band turns yellow, and the left half empties from below, up to that customer | "We say no to one payment. The machine goes back to that moment, in less than a second. The process, the files and the AI's memory of the talk. This time it hears 'no', and why. The customers before that it still remembers, so it does only the rest again." |
| **2:05** | Press Enter. Payments appear on the right. Then the yellow band again: the bank said no | "Now the person says yes, and it all leaves. But the bank refuses one, long after the AI wrote 'paid' to that customer. That e-mail was still in our hands. The machine goes back again, by itself, and the AI writes the truth instead." |
| **2:35** | Press Enter. "Done. Both sides say the same" | "Both sides say the same. A processor does this when it guesses wrong: it throws away what it did too early. We do it with a whole machine, and with the outside world." |
| **2:45** | The README: the numbers, then the limits | "The hard part is that the machine and the world must agree, whatever dies. We tested it with a hundred thousand random histories and half a million crashes. What it cannot do: take back what was sent. And the person in this demo is a script of ours." |

**What must be true of what we say then:**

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

**In one sentence:** An AI agent works ahead of approval on guessed answers. When one is wrong,
its whole virtax machine goes back, memory included, and so does every other machine that could have heard of it.

**In short:**

> An AI agent works in a virtax machine that can reach only our gateway, which is a virtax host service. The gateway holds payments and shipments for approval.
> It saves the machine before answering with a guess. Model calls leave immediately and cannot be undone.
>
> A person looks at everything once, and says yes or no. When the person or the real receiver says no, the running machine goes back to the
> moment it asked, by itself, and the same process hears the truth. Dependent held actions never leave. The agent is Claude Code, unchanged. Ordinary
> programs work the same way.
>
> Machines talk to each other, so a wrong guess spreads. The gateway writes down who heard from whom. When a guess was wrong, every machine that could have
> heard of it goes back to just before it first could, all by themselves, and the others keep running. The programs in them are ordinary ones and know nothing of it.
>
> The hard part is to keep a machine's saves and the outside world in agreement while things crash. We kill the gateway and the undo at
> every step, on a real virtax, and check 100,000 random histories. One command shows the demo: `demo/spread.sh`. You pick which payment
> the bank refuses, after everything has happened, and who goes back depends on it. Another runs all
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
