# 14 — Can ordinary programs be held without changing them?

22 December 2026. Today a program must be written to ask our gateway. This asks whether `curl https://api.payments.example/…`,
from a program that knows nothing of us, can be held in the same way. **Yes for many programs, on a real virtax. It is not
built into the gateway yet.** The experiment is on the branch `feature/14-spike-normal-programs`.

## How

The machine stays as closed as it is now. Two things are put in it before its first checkpoint, so every copy has them:

- `/etc/hosts` gives the names of the websites we hold the gateway's address;
- the machine's list of trusted certificate authorities has one of ours, made for this server, so HTTPS works.

The gateway answers under the website's name, and virtax's `WhoIs` still says which machine is asking.

## What we saw

GitHub run 51122080249, each sending a POST over HTTPS to a made-up payment website from a closed machine:

| Program | Reached the gateway |
|---|---|
| curl | Yes, unchanged |
| wget | Yes, unchanged |
| Python 3.13, its own library | Yes, unchanged |
| curl in a copy of the machine | Yes, and it is known as the copy |
| Node 24 | Only with the setting `NODE_USE_SYSTEM_CA=1`: it brings its own list of authorities |
| curl, to a website we did not name | No: it stays closed |

## The two hard questions

**Programs send no key.** Our agents ask again with the same key when an answer is lost in a capture. Ordinary programs do not.
A copy would then find its request unanswered, ask again, and be held twice. So a checkpoint must not cut a request in two:

1. Closing the gate stops new requests from being recorded. They wait, and are not refused.
2. The gate counts as closed only when each recorded request's connection has been closed by the machine. A program that
   waits for its answer closes after it has read it, so the answer is in the memory that is about to be captured.
3. If a machine does not close in time, the checkpoint fails and says so. Nothing is captured.

In the copy, a request that was waiting finds its connection dead, and was never recorded. The program sees an ordinary
network error, and a retry is held once.

**Not solved:** a program that gives up waiting closes too, without its answer. If it asks again, without a key, it is held
twice. That is so with any website and without us, but we would have to show such pairs to the reviewer.

 All of this is reasoned and not yet tested; `test/histories.test.ts` and kill-test 3 must
show it before we claim it.

**Programs want an answer.** The true answer exists only after a commit. We can say `202` and "held", never invent a payment's
id. That is enough for e-mail, webhooks and "do this" calls. A program that needs what the website would say cannot go on, and
reads need a route that passes them through at once.

## What will not work

Programs that trust only their own certificate list, unless told otherwise; programs that pin a certificate; anything that is
not HTTP; websites whose names we were not given, which stay closed.

## Recommendation

Build it on 27 December, after the demo has run on our own server: HTTPS under given names, with the closing rule above. The
claim would be: *a program you did not change, in a machine you can copy and undo, and nothing it sends gets out until you say so.*
